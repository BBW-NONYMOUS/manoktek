"""Live ESP32 BLE check. Requires Python package bleak and Bluetooth enabled.

python scripts/firmware-test/ble_smoke.py
Add --exercise-relays to briefly switch each output and return both to automatic.
"""

import argparse
import asyncio
import json
import math
import sys
import time

from bleak import BleakClient, BleakScanner

SERVICE = "7a6d1001-6b2f-4c8e-9d31-8f2a6b1c0001"
READING = "7a6d1002-6b2f-4c8e-9d31-8f2a6b1c0001"
CONTROL = "7a6d1003-6b2f-4c8e-9d31-8f2a6b1c0001"


def sample(data):
    value = json.loads(bytes(data))
    assert value["id"] == "MANOKTEK-ESP32-001", value
    gas_key = "nh3" if "nh3" in value else "gas_ppm_est"
    for key in ("t", "h", gas_key):
        assert key in value, value
        assert value[key] is None or (type(value[key]) in (int, float) and math.isfinite(value[key])), value
    if "nh3_raw" in value:
        assert type(value["nh3_raw"]) is int and 0 <= value["nh3_raw"] <= 4095, value
    return value


async def main(exercise_relays):
    device = await BleakScanner.find_device_by_filter(
        lambda d, a: a.local_name == "MANOKTEK_ESP32" or SERVICE in a.service_uuids,
        timeout=20,
    )
    if device is None:
        raise RuntimeError("ESP32 was not found. Check its power and Bluetooth advertising.")
    print(f"Found {device.name} ({device.address})", file=sys.stderr, flush=True)
    report = {"device": device.address, "samples": [], "relay_checks": []}
    async with BleakClient(device, timeout=20, winrt={"use_cached_services": False}) as client:
        assert client.services.get_service(SERVICE), "ManokTek service missing"
        assert "notify" in client.services.get_characteristic(READING).properties
        control = client.services.get_characteristic(CONTROL)
        report["relay_control_supported"] = control is not None and "write" in control.properties
        if exercise_relays and not report["relay_control_supported"]:
            raise RuntimeError("This reference sketch supports sensor readings only; relay control is not available.")
        report["initial_sample"] = sample(await client.read_gatt_char(READING))
        print(f"Initial sample: {report['initial_sample']}", file=sys.stderr, flush=True)
        complete = asyncio.Event()
        failures = []

        def notified(_, data):
            try:
                report["samples"].append(sample(data))
                print(f"Notification {len(report['samples'])}/3", file=sys.stderr, flush=True)
                if len(report["samples"]) >= 3:
                    complete.set()
            except Exception as error:
                failures.append(str(error))
                complete.set()

        await client.start_notify(READING, notified)
        await asyncio.wait_for(complete.wait(), timeout=40)
        assert not failures, failures
        await client.stop_notify(READING)

        async def status():
            value = json.loads(bytes(await client.read_gatt_char(CONTROL)))
            for key in ("fan", "bulb", "fan_manual", "bulb_manual"):
                assert type(value[key]) is bool, value
            assert type(value["ack"]) is int, value
            return value

        if report["relay_control_supported"]:
            report["initial_relays"] = await status()
        seq = int(time.time() * 1000) % 1_000_000_000

        async def command(value):
            nonlocal seq
            seq += 1
            await client.write_gatt_char(
                CONTROL, json.dumps({**value, "seq": seq}).encode(), response=True
            )
            state = await status()
            assert state["ack"] == seq, state
            print(f"Command {seq}: {value} -> {state}", file=sys.stderr, flush=True)
            return state

        if exercise_relays:
            try:
                for relay in ("fan", "bulb"):
                    for on in (False, True):
                        before = await status()
                        state = await command({relay: on})
                        assert state[relay] == on and state[f"{relay}_manual"], state
                        other = "bulb" if relay == "fan" else "fan"
                        assert state[other] == before[other], state
                        assert state[f"{other}_manual"] == before[f"{other}_manual"], state
                        # The 2-second sensor loop must not erase a manual override.
                        await asyncio.sleep(2.5)
                        state = await status()
                        assert state["ack"] == seq, f"Another client changed the outputs: {state}"
                        assert state[relay] == on and state[f"{relay}_manual"], state
                        report["relay_checks"].append({"relay": relay, "on": on, "state": state})
            finally:
                state = await command({"auto": True})
                assert not state["fan_manual"] and not state["bulb_manual"], state
                report["automatic_restored"] = state
            for invalid in (
                b'{"seq":1,"fan":"invalid"}', b'{"seq":1,"fan":true,"bulb":false}',
                b'{"fan":true}', b'{"seq":-1,"fan":true}', b'{"seq":1.5,"bulb":true}',
                b'{"seq":0,"fan":true}', b'{"seq":1,"auto":false}', b'not json',
            ):
                before = await status()
                await client.write_gatt_char(CONTROL, invalid, response=True)
                after = await status()
                assert after["ack"] == before["ack"], after
                assert not after["fan_manual"] and not after["bulb_manual"], after
            report["invalid_command_rejected"] = True
    # A fresh connection verifies advertising resumes after disconnect.
    await asyncio.sleep(2)
    async with BleakClient(device, timeout=20, winrt={"use_cached_services": False}) as client:
        report["reconnect_sample"] = sample(await client.read_gatt_char(READING))
    report["passed"] = True
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--exercise-relays", action="store_true")
    asyncio.run(main(parser.parse_args().exercise_relays))

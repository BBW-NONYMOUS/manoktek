"""Check live calibration command guards without inventing reference data or writing a profile.

python scripts/firmware-test/calibration_smoke.py --port COM6
Starts a temporary RAM-only session, checks invalid commands, then cancels.
"""
import argparse
import json
import re
import time
from pathlib import Path

import serial


def main(port):
    connection = serial.Serial()
    connection.port, connection.baudrate, connection.timeout = port, 115200, 0.25
    connection.dtr = connection.rts = False
    report = {"port": port, "checks": []}
    connection.open()
    with connection:
        connection.reset_input_buffer()

        def expect(command, expected):
            connection.write(command.encode() + b"\n")
            deadline = time.monotonic() + 7
            while time.monotonic() < deadline:
                line = connection.readline().decode(errors="replace").strip()
                if expected in line:
                    report["checks"].append({"command": command, "response": line})
                    return line
            raise AssertionError(f"No expected response to {command!r}: {expected!r}")

        expect("MQ HELP", "MQ commands:")
        before = expect("MQ STATUS", "MQ CAL STATUS:")
        active_before = re.search(r"active=(\d)", before).group(1)
        expect("MQ SAVE", "save rejected")
        try:
            expect("MQ BEGIN", "session started")
            expect("MQ POINT 0", "reference must be")
            expect("MQ POINT nan", "reference must be")
            expect("MQ POINT 25junk", "reference must be")
            expect("MQ CHECK 501", "reference must be")
            expect("MQ FIT", "fit REJECTED")
            expect("MQ SAVE", "save rejected")
            expect("X" * 80, "command rejected")
            expect("MQ STATUS\x00MQ SAVE", "command rejected")
        finally:
            expect("MQ CANCEL", "previous active profile retained")
        after = expect("MQ STATUS", "MQ CAL STATUS:")
        assert f"active={active_before}" in after and "session=0 points=0" in after, after
    report["passed"] = True
    target = Path("build/mq-live-calibration-smoke.json")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", default="COM6")
    main(parser.parse_args().port)

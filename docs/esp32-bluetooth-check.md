# ESP32 Bluetooth connection check

## Sensor and LCD diagnostics

The current sketch reads the DHT22 every 2.5 seconds, allows 2 seconds at
startup, and reports failed/out-of-range reads instead of reusing old values
as fresh measurements. `DHT22 ERROR!` means the read failed; it does not
identify the physical cause. Compare the serial diagnostic at 115200 baud
with the LCD. Check GPIO 23, common ground, the sensor supply, and the data
pull-up if failures persist. If failures coincide with relay switching,
inspect supply stability and load interference.

LCD lines are padded and written once per update to avoid clear/redraw
flicker. Scrambled characters while serial readings remain valid point to a
different path: inspect LCD power, I2C SDA 21/SCL 22, ground, and connections.

The second LCD row shows calibrated NH3 with two decimals and `Low`, `Mod`
or `Hi`. Values below detection show `<5ppm`; over-range values show
`NH3:>500ppm High`. Before confirmed calibration, it shows raw ADC plus `UNCAL`
and sends no numeric ppm. Live serial calibration is described in
[the calibration guide](mq137-live-calibration.md). The uncalibrated test mapping has been removed.
See [MQ accuracy](mq137-accuracy.md) for the conversion, fault meanings,
calibration requirements and separate raw ADC trend. Historical verification
sections below describe earlier firmware behavior, not the current ppm policy.

The LDR averages ten readings and uses a 100-count release band. Set
`LDR_DARK_WHEN_HIGH` in secrets.h to match the actual divider orientation.

Use `firmware/manoktek_esp32/manoktek_esp32.ino` with the ESP32 Dev Module board
and Huge APP partition. Install Arduino libraries Blynk, DHT sensor library,
Adafruit Unified Sensor, LiquidCrystal I2C, and ArduinoJson 7. Copy
`secrets.example.h` to `secrets.h` and configure the existing WiFi/Blynk values.
Bluetooth starts before WiFi and does not require an internet connection.

```powershell
arduino-cli board list
arduino-cli compile --fqbn esp32:esp32:esp32:PartitionScheme=huge_app firmware/manoktek_esp32
# Replace COM6 with the USB serial port reported for your ESP32.
arduino-cli upload -p COM6 --fqbn esp32:esp32:esp32:PartitionScheme=huge_app,UploadSpeed=115200 firmware/manoktek_esp32
```

In the installed ManokTek app, open **Bluetooth**, scan for `MANOKTEK_ESP32`,
and connect to the matching registered node or choose **Connect for live readings**.
The serial ID is `MANOKTEK-ESP32-001`. Bluetooth requires the installed native
app; Expo Go cannot use the Bluetooth module.

Verify that fresh temperature, humidity, and ammonia samples arrive every
10 seconds. This sketch sends `nh3_raw` for diagnostics and numeric `nh3` only with
confirmed calibration and a usable in-range conversion.

In **Settings > Controls**, switch each relay and verify its confirmed state.
Manual states must survive the next sensor update. Finish with **Return to
automatic control**. Overrides otherwise expire after 30 minutes. GPIO readback
confirms the output signal; check the physical fan and bulb separately.

To repeat the BLE protocol check from a Bluetooth-equipped computer:

```powershell
python -m pip install bleak
python scripts/firmware-test/ble_smoke.py
# This option switches the connected fan/bulb outputs, then restores automation.
python scripts/firmware-test/ble_smoke.py --exercise-relays
```

The script checks service discovery, a readable sample, three notifications,
relay status, and reconnecting after disconnect. The relay option also checks
OFF/ON commands, acknowledgement sequences, persistence across sensor updates,
return to automatic mode, and rejection of an invalid command.

Keep ManokTek open for collection. Disconnect and reconnect once in the app,
then confirm the readings resume. Direct Bluetooth readings and local history
work without phone internet; cloud sync requires a registered node and internet.

## Hardware verification, 19 October 2026

Verified with the USB-connected ESP32-D0WD on COM6 and the installed ManokTek
Android app on the connected Huawei EVE-LX9:

- Firmware compiled and uploaded at 115200 baud; flash hashes verified.
- Phone reconnected automatically after flashing and showed fresh temperature,
  humidity, ammonia test estimates, and raw ADC values.
- Computer received three complete notifications while the phone remained connected.
- Fan and bulb OFF/ON commands were acknowledged and retained across sensor updates.
- Phone Settings switches also confirmed OFF/ON commands for both outputs.
- Return to automatic control cleared both manual overrides.
- Invalid commands did not advance the acknowledgement or enable an override.
- Computer disconnected and reconnected successfully.
- All 87 app Bluetooth tests, lint, and TypeScript checks passed.

Protocol output is saved locally in `build/esp32-ble-smoke.json`; phone screenshots
are `build/esp32-bluetooth-phone.png` and `build/esp32-relays-phone.png`.
These checks verify Bluetooth communication and GPIO state. Physical load
operation, ammonia concentration accuracy, the full 30-minute expiry, and
cloud upload were not established by this test.

## Sensor fix verification, 20 October 2026

- Compiled with ESP32 core 3.3.11 for ESP32 Dev Module / Huge APP:
  1,706,470 bytes of program storage and 64,708 bytes of global RAM.
- Uploaded to the ESP32-D0WD on COM6 at 115200 baud; flash hashes verified.
- The subsequent 55-second serial check captured 22 valid DHT reading pairs
  and five complete outgoing sample messages, with no reported sensor errors.
  The last temperature/humidity were 31.8 C / 70.5%; these are live readings,
  not independently verified accuracy measurements.
- The gas output explicitly reported `UNCAL estimate`; raw ADC 140 still maps
  to 30 on the legacy test scale. Actual concentration remains unverified.
- Both C++11 compile-time regression suites passed, as did all 11 Bluetooth
  payload parser tests and TypeScript checking.
- App lint reported three errors in the untouched `src/features/alerts/AlertPopup.tsx`.
- The Bluetooth smoke check could not run because the computer's Bluetooth
  radio was powered off. Live BLE reception/reconnection was not reverified.

Serial evidence: `build/esp32-sensor-serial-review.json`. The short observation
did not reproduce the intermittent LCD error or verify the LCD visually;
its exact physical cause remains undetermined. Wiring, power, pull-up, and
I2C checks above remain relevant if it recurs.

## Intermittent MQ error investigation, 20 October 2026

The reported intermittent `MQ SENSOR ERROR` was not reproduced during the
40-second pre-change serial observation. Sixteen usable MQ readings were
captured. Code review found that the raw ADC test mode unnecessarily depended
on successful voltage-to-resistance conversion, and that checking only the
averaged ADC could conceal individual rail failures. The firmware now separates
test-mode validation from calibrated conversion, filters isolated rail samples,
and reports the specific faults listed above. No R0 was invented or calibrated.

The final firmware compiled for ESP32 Dev Module / Huge APP (1,706,786 bytes
program storage, 64,708 bytes global RAM) and was uploaded to the ESP32-D0WD
on COM6 at 115200 baud. Flash hashes verified. The following 60-second serial
check captured 24 MQ readings and 24 `MQ diagnostic: OK` messages, with no
MQ faults. This short check does not establish the original intermittent
physical cause or prove it cannot recur. LCD appearance and BLE reception
were not independently checked in this run. The live value still uses the
uncalibrated test scale; a displayed 30 does not establish 30 ppm.

Both C++11 compile-time regression suites, app lint, TypeScript checking,
and the tracked-file whitespace check passed. Serial evidence is saved locally
in `build/mq-before-fix.json` and `build/mq-after-fix.json`.

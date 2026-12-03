# Welcome to your Expo app 👋

This is an [Expo](https://expo.dev) project created with [`create-expo-app`](https://www.npmjs.com/package/create-expo-app).

This project targets **Expo SDK 58**. Use an Expo Go Android build that supports
SDK 58. SDK 58 is currently on Expo's beta/next release channel. Existing native
development builds must be rebuilt after this upgrade.

## Get started

To build a standalone Android APK through GitHub Actions and `make apk`, see
[Android APK build setup](docs/android-apk-build.md).

Google sign-in requires an installed ManokTek development build. Expo Go does
not include the Google native module. See [Google sign-in setup](docs/google-sign-in.md)
for build commands and Google/Supabase configuration.

1. Install dependencies

   ```bash
   npm install
   ```

2. Start the app

   ```bash
   npm run start:go
   ```

`npm run start:go` explicitly opens Expo Go and clears Metro's cache. After
installing a ManokTek development build, use `npm run start:dev` instead.
`npm start`, `npm run android`, and `npm run ios` also target Expo Go by default.

For your personal Android phone, run `npm run start:phone` and scan the new QR
code inside Expo Go. This uses a tunnel, so the phone can connect even when LAN
addresses or Windows firewall rules prevent a direct connection. Keep the
terminal running. Android Expo Go skips remote push notifications and Google
sign-in; those require the installed development build.

In the output, you'll find options to open the app in a

- [development build](https://docs.expo.dev/develop/development-builds/introduction/)
- [Android emulator](https://docs.expo.dev/workflow/android-studio-emulator/)
- [iOS simulator](https://docs.expo.dev/workflow/ios-simulator/)
- [Expo Go](https://expo.dev/go), a limited sandbox for trying out app development with Expo

You can start developing by editing the files inside the **app** directory. This project uses [file-based routing](https://docs.expo.dev/router/introduction).

## Bluetooth sensor (ESP32 without WiFi)

For firmware upload steps and a repeatable live Bluetooth/relay test, see
[ESP32 Bluetooth connection check](docs/esp32-bluetooth-check.md).

The app can pair with an ESP32 node over Bluetooth Low Energy (side menu >
**Bluetooth**). Readings are grouped into the same validated 5-minute records the
firmware makes, saved on the phone first, and uploaded to Supabase when online.
Design: [docs/superpowers/specs/2026-10-10-ble-pairing-design.md](docs/superpowers/specs/2026-10-10-ble-pairing-design.md).

- **Needs a development build.** Expo Go has no Bluetooth module. Rebuild after
  pulling this change (`npx expo prebuild --platform android`, then
  `npx expo run:android`, or `eas build --profile development`), then use
  `npm run start:dev`.
- **Needs the database migration** `supabase/migrations/20261010000001_ble_ingest.sql`
  (`npx supabase db push`), which adds `ingest_ble_readings`, `ble_heartbeat` and
  `devices.serial_id`. While connected, the phone sends a heartbeat every minute so
  the node shows online; with no phone nearby it shows offline, as a WiFi node would.
- **Works while the app is open.** No readings are collected in the background.

What the ESP32 must provide:

| Item | Value |
| --- | --- |
| Advertised name | `MANOKTEK_ESP32` (or advertise the service UUID) |
| Service UUID | `7a6d1001-6b2f-4c8e-9d31-8f2a6b1c0001` |
| Notify characteristic | `7a6d1002-6b2f-4c8e-9d31-8f2a6b1c0001` |
| Message (one per notification, about every 10 s) | `{"id":"MANOKTEK-ESP32-001","t":28.5,"h":65.2,"nh3":12.4}` |

`id` is optional; when present it must match the node's **Serial key id**
(Admin > sensor node). `t` is °C, `h` is %RH, `nh3` is ppm; `null` means a read
failure. Only [src/features/ble/payload.ts](src/features/ble/payload.ts) knows
this format.

The matching ESP32 sketch is [firmware/manoktek_esp32/manoktek_esp32.ino](firmware/manoktek_esp32/manoktek_esp32.ino):
copy `secrets.example.h` to `secrets.h` (git-ignored) with your WiFi and Blynk
values, choose **ESP32 Dev Module** with **Partition Scheme: Huge APP**, and upload.
MQ ppm now requires confirmed sensor/circuit calibration: set measured
`MQ_R0_KOHM`, verified `MQ_CURVE_A`/`MQ_CURVE_B`, actual circuit settings,
and `MQ_CALIBRATION_CONFIRMED` in `secrets.h`, or use a reference-checked live profile.
Until then the LCD shows raw ADC plus `UNCAL`, and Bluetooth sends
`nh3:null` plus `nh3_raw`.
The old ADC 70–112 to 0–30 display mapping and raw ADC warning thresholds
are removed. Raw ADC movement is a separate qualitative trend.
Warnings use calibrated ppm: LOW ≤15, MODERATE >15 and <25, HIGH ≥25.
Above the 500 ppm measurement range, the firmware reports >500 and keeps
High fan demand instead of clamping the number or treating it as Low.
See [MQ accuracy and calibration](docs/mq137-accuracy.md) for the equations,
load/divider assumptions, fault behavior, tests and remaining accuracy limits.
For reference-based calibration without rebuilding, see
[live USB calibration](docs/mq137-live-calibration.md): `MQ BEGIN`, `MQ POINT`,
`MQ FIT`, an independent `MQ CHECK`, then `MQ SAVE`.

The currently selected reference sketch sends `gas_ppm_est`, `gas_warning`,
and `nh3_raw`. The app accepts these fields, labels the live ammonia value as
estimated, and saves usable values through the existing five-minute history
and upload queue. This temporary ADC mapping is not calibrated ppm; the
current history schema does not retain a separate estimate flag. Do not use
these records as evidence of measured ammonia concentration. The current sketch
also supports the app's Fan and Bulb switches over Bluetooth, with separate
30-minute overrides and confirmed GPIO state. Return to automatic control
restores both sensor rules immediately.
For pairing and upload verification, see [reference sketch Bluetooth setup](docs/reference-sketch-bluetooth.md).
`firmware/manoktek/manoktek_esp32.ino` is the unchanged reference copy.

Automatic control uses the reference wiring, with ammonia control based on the displayed value:

| Function | GPIO / rule |
| --- | --- |
| DHT22 | GPIO 23; read every 2.5 seconds; invalid/out-of-range readings are unavailable |
| MQ-137 | GPIO 35; at least 8/10 usable samples; calibrated LOW ≤15, MODERATE >15–<25, HIGH ≥25 |
| LDR | GPIO 34; average 10 samples; dark above 1500, release at/below 1400; configurable polarity |
| Fan | GPIO 19; active LOW; ON when valid temperature >35°C or ammonia value ≥25 |
| Bulb | GPIO 18; active LOW; follows the filtered LDR state with hysteresis |

At exactly 35°C the temperature alone does not turn on the fan; at exactly
1500 a previously off bulb stays off; an on bulb remains on until ADC falls to 1400. Manual overrides take priority until returned to
automatic control or their 30-minute timeout. Relay readback confirms GPIO
state, so physically verify the relay contacts, load power, fan and bulb.
Below 25, ammonia demand turns OFF; a temperature above 35°C can still keep
the fan ON. Invalid or uncalibrated ammonia readings report a specific fault and preserve the
last ammonia fan decision until the next usable reading.

The ammonia boundaries and fan decisions have compile-time tests:
`scripts/firmware-test/ammonia_control.test.cpp` and
`scripts/firmware-test/sensor_processing.test.cpp`. Run them with any C++11+
compiler using `-std=c++11 -fsyntax-only` (including the ESP32 toolchain).

Pair inside ManokTek's **Bluetooth** screen: scan for `MANOKTEK_ESP32`, choose
the matching sensor node, and ensure its Serial key id is `MANOKTEK-ESP32-001`.
If no house or node has been registered yet, choose **Connect for live readings**.
Direct mode works with or without internet while the app is open. Bluetooth and
Analytics show recent hardware samples and locally saved 5-minute history
(Recent: live samples; Week: 5-minute records; Month/Year: 12-hour summaries).
Incomplete windows (fewer than 24 good samples, e.g. connecting mid-window)
still chart their median; invalid records appear as gaps. Completed records are
stored per signed-in user and ESP32 on this phone: 5-minute records for 14 days,
then 12-hour summaries for a year. Choose **Assign a registered node** later
to move these records into the existing offline upload queue. Cloud history and
cross-phone access require that registration; no placeholder house is created.
This is a BLE GATT connection; it does not require a PIN in Android Bluetooth
settings. Enable Bluetooth and grant Nearby devices permission when prompted.
On Android 11 and earlier, also grant Location permission and switch on the
phone's Location setting so Android allows BLE scans.

The firmware keeps advertising after a client connects while connection slots
remain available (three BLE connections with the installed ESP32 core). A
connected diagnostic app therefore does not hide the node from ManokTek.
Other BLE GATT clients can discover the same service and read/subscribe to the
reading characteristic above. This firmware does not provide Bluetooth Classic
serial/audio profiles or require a PIN-based bond.

**Settings > Controls** provides Fan (GPIO 19) and Bulb (GPIO 18) switches for
the connected ESP32, including direct mode without a registered house. These
work over Bluetooth with or without internet. Switches show confirmed GPIO
output states; disconnected, unknown and pending controls are disabled.
Manual changes override sensor automation for 30 minutes. **Return to automatic
control** restores both relays to their existing sensor rules immediately.
The read/write control characteristic is `7a6d1003-6b2f-4c8e-9d31-8f2a6b1c0001`:
write `{"seq":123,"fan":true}`, `{"seq":124,"bulb":false}`, or
`{"seq":125,"auto":true}` with a response, then read status and match `ack` to
the command sequence. State includes `fan`, `bulb`, `fan_manual`, `bulb_manual`.
Both the updated app and updated firmware are needed for these controls.

For a hardware test, connect the ESP32 in **Bluetooth**, then open
**Settings > Controls**. Switch Fan OFF/ON and Bulb OFF/ON one at a time and
check the physical fan and light. A confirmed switch means the ESP32 applied
the GPIO output; physical operation also depends on the relay wiring and load
power. Read raw ADC/trend diagnostics over USB; calibrated ppm appears in
**Analytics > Recent** only after calibration. Finish with **Return to automatic control** in Settings.
The same test works with phone WiFi and mobile data off while Bluetooth stays on.

GPIO readback cannot confirm that the physical bulb has power or that the
relay contacts are wired correctly. If GPIO 18 changes but the bulb does not, check relay input IN,
relay supply/common ground, trigger polarity, and the bulb's COM/NO contacts
with load power disconnected.

MQ-137 `CAL REQUIRED` means R0/curve settings are missing or unconfirmed.
It does not mean the ADC failed. Configure calibration only after reference
validation, not to force a desired number. Firmware settings are not downloaded
from the app's Calibration screen. See [MQ accuracy](docs/mq137-accuracy.md).
Input low means a zero ADC signal, not proven low ammonia. A floating
unconnected wire can still give plausible ADC values; software cannot reliably
detect every wiring fault. Serial diagnostics include raw ADC, pin voltage,
reconstructed AO, Rs, raw movement and the ppm validity reason.

```bash
arduino-cli compile --fqbn esp32:esp32:esp32:PartitionScheme=huge_app firmware/manoktek_esp32
arduino-cli upload -p COM3 --fqbn esp32:esp32:esp32:PartitionScheme=huge_app firmware/manoktek_esp32
```

## Risk alert pop-ups

When a reading reaches a Moderate or High threshold, the operator app opens a
pop-up instead of relying on the colour of the risk card. It shows what
happened, the reading, the limit that was crossed, the safe range, whether the
condition is still going on, and what to do. Logic: [src/features/alerts/risk-events.ts](src/features/alerts/risk-events.ts);
dialog: [src/features/alerts/RiskAlertDialog.tsx](src/features/alerts/RiskAlertDialog.tsx).

- **Sources.** Saved alerts (WiFi nodes send them; Bluetooth uploads raise them
  in the database, below), the latest 5-minute reading of every node (so it
  also works without internet), and, for a sensor connected directly over
  Bluetooth, live samples that must agree `critical_confirm_readings` (3) times
  in a row.
- **Once per condition and level.** A node + parameter pops up when it becomes
  Moderate, and again if it becomes High; easing off does not pop up, and a
  safe reading shows a short "back to normal" message. High is always shown
  first; others wait behind it.
- **Buttons.** *I Understand* acknowledges the saved alert(s). *Remind me later*
  only closes the pop-up: the alert stays unread, and a High condition comes
  back after `notification_interval_minutes` (15) if it is still High. On app
  start, unread High alerts from the last 12 hours pop up again.
- **Settings.** Moderate warnings and sensor problems follow the profile
  toggles; High is always shown. Mute Alarm silences sound only, never the
  pop-up. Vibration follows Settings › Vibration.
- **Direct Bluetooth sensor (no registered node).** Each pop-up is saved on the
  phone (per user, 90 days) so it appears in Alerts, Recent Notifications and the
  alert detail, and *I Understand* acknowledges it. While the app is in the
  background a phone notification is shown instead (needs notification
  permission; not in Android Expo Go). Logic: [src/features/alerts/local-alerts.ts](src/features/alerts/local-alerts.ts).
- **Needs the database migration** `supabase/migrations/20261020000001_ble_health_alerts.sql`
  (`npx supabase db push`). After each Bluetooth upload, `raise_ble_alerts`
  applies the firmware rule: `standard_confirm_records` (2) Moderate/High
  records in a row, once per episode plus once on Moderate → High, and only
  when the newest record is under 15 minutes old (an old backlog never alerts).
  These alerts reach Alerts history and push notifications like WiFi alerts.

## Get a fresh project

When you're ready, run:

```bash
npm run reset-project
```

This command will move the starter code to the **app-example** directory and create a blank **app** directory where you can start developing.

## Learn more

To learn more about developing your project with Expo, look at the following resources:

- [Expo documentation](https://docs.expo.dev/): Learn fundamentals, or go into advanced topics with our [guides](https://docs.expo.dev/guides).
- [Learn Expo tutorial](https://docs.expo.dev/tutorial/introduction/): Follow a step-by-step tutorial where you'll create a project that runs on Android, iOS, and the web.

## Join the community

Join our community of developers creating universal apps.

- [Expo on GitHub](https://github.com/expo/expo): View our open source platform and contribute.
- [Discord community](https://chat.expo.dev): Chat with Expo users and ask questions.

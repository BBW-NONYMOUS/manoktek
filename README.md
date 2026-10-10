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
Calibrate the MQ-137 (`MQ_R0_KOHM`) as the sketch explains; until then ammonia is
sent as `null`.

```bash
arduino-cli compile --fqbn esp32:esp32:esp32:PartitionScheme=huge_app firmware/manoktek_esp32
arduino-cli upload -p COM3 --fqbn esp32:esp32:esp32:PartitionScheme=huge_app firmware/manoktek_esp32
```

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

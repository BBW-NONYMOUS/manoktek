# Testing Google sign-in on a phone

Google sign-in uses a native module that Expo Go does not contain. Install a
ManokTek development build once, then open the project in that app.

## Android development build

From the project directory:

```sh
npx eas-cli@latest login
npx eas-cli@latest build:configure
npx eas-cli@latest build --platform android --profile development
```

Before building, set these public variables in the EAS `development` environment
(the local `.env` is ignored by Git and must not be relied on for cloud builds):

- `EXPO_PUBLIC_SUPABASE_URL`
- `EXPO_PUBLIC_SUPABASE_ANON_KEY`
- `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`

Use the **Web application** OAuth client ID for the last variable, not the Android
client ID. Never put a Google client secret or Supabase service-role key in an
`EXPO_PUBLIC_` variable.

In Google Cloud, create an Android OAuth client for package `ph.edu.um.manoktek`
and the SHA-1 of the signing certificate used by this build. Retrieve the
certificate fingerprint with `npx eas-cli@latest credentials --platform android`.
Different signing certificates require their own Android OAuth clients.

In Supabase Authentication > Sign In / Providers > Google, enable Google and
include the same Web client ID in the allowed client IDs. This native flow sends
an ID token without a nonce; configure the provider's nonce setting accordingly.

Install the APK using the EAS build link, then run:

```sh
npm run start:dev:phone
```

The tunnel connects your phone even when it uses mobile data or different Wi-Fi.
Open the QR code in the installed **ManokTek** app. Tap Google sign-in, choose an
account, and confirm the app opens the account's dashboard. Sign out and repeat
to check account switching. Closing the account picker should leave you on login.

## iPhone

Use the same development profile with `--platform ios`, register the phone with
EAS, and provide `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`. The `iosUrlScheme` in
`app.json` must be the reversed iOS OAuth client ID. A physical-device iOS build
requires Apple signing credentials.

## Troubleshooting

- **No development build installed:** `expo start --dev-client` only starts the
  JavaScript server. Build and install the app first, using the EAS APK above or
  `npx expo run:android --device` with an Android SDK and USB-connected phone.
  Uninstalling ManokTek removes this build. On this computer, a saved APK is in
  `.expo/development-builds/manoktek-debug.apk`; connect one Android device by USB
  and run `npm.cmd run install:android` to restore it, then `npm.cmd run start:dev`.
  The saved APK is a local cache and is not included in Git clones.
  In Windows PowerShell, use `npx.cmd` and `npm.cmd` if execution policy blocks
  the `.ps1` launchers.
- **Windows native filename longer than 260 characters:** build from a short
  folder and use Ninja 1.12 or newer. After Expo generates the Android project,
  run the following from its `android` folder to shorten generated C++ filenames:

  ```powershell
  .\gradlew.bat app:assembleDebug -PreactNativeArchitectures=arm64-v8a --init-script ..\scripts\android-cmake-paths.gradle
  adb install -r .\app\build\outputs\apk\debug\app-debug.apk
  ```

  Set `ANDROID_HOME` to your Android SDK folder if Gradle cannot find it. Then
  start the server from your working project with `npm.cmd run start:dev` and
  open the installed ManokTek app.
- **Expo Go message:** launch the installed development build.
- **Android DEVELOPER_ERROR / code 10:** check the package name and build SHA-1 in
  the Android OAuth client.
- **Provider disabled / invalid audience:** check Supabase's Google provider and
  the Web client ID.
- **Configuration changed:** restart Metro after changing `.env`; rebuild after
  changing native plugins or the iOS URL scheme.

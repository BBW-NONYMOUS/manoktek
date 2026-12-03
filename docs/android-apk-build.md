# Build an Android APK from GitHub

The **Build Android APK** workflow runs lint, TypeScript checks, all application
tests and database migration tests, calls
`make apk` to request a signed standalone APK from Expo EAS, waits for the build,
and verifies that the release APK renders an interactive screen and stays open for 45 seconds on an Android
emulator before attaching `manoktek.apk` to the GitHub Actions run. Compilation happens on
EAS, not on the GitHub runner. EAS build usage and queue limits still apply.

By default the workflow now compiles on the GitHub runner itself (`make apk-local`,
which runs `eas build --local`: Gradle and CMake on the runner, with the signing key
and the preview environment variables fetched from EAS). This does not wait in the
EAS build queue. Choose **build_on: eas** when starting the workflow to compile on
EAS instead. Pushing a version tag such as `v1.0.7` also starts a runner build.

## One-time setup

1. In the Expo account that can access the ManokTek EAS project, create a personal
   access token: <https://expo.dev/accounts> > account settings > Access tokens.
2. In the GitHub repository, go to **Settings > Secrets and variables > Actions**
   and add a repository secret named `EXPO_TOKEN` with that token. The workflow
   also accepts the existing `MANOKTEK` secret name; `EXPO_TOKEN` takes precedence
   when both are present.
3. In the ManokTek project on Expo, open **Environment variables**, select the
   **preview** environment, and configure these public build values:

   | Variable | Value |
   | --- | --- |
   | `EXPO_PUBLIC_SUPABASE_URL` | Your Supabase project URL |
   | `EXPO_PUBLIC_SUPABASE_ANON_KEY` | Your Supabase anon/publishable key |
   | `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` | Web OAuth client ID, if using Google sign-in |

   The `preview` profile in `eas.json` uses this environment. Local `.env` values
   are not available to GitHub. Do not put device keys, Wi-Fi passwords, Google
   client secrets, or Supabase service-role keys in `EXPO_PUBLIC_` variables.
   The EAS project ID is already configured in `app.json`.
4. Before the first non-interactive CI build, configure the Android signing
   keystore interactively from this project:

   ```sh
   npx eas-cli@latest login
   npx eas-cli@latest credentials --platform android
   ```

   Select the `preview` profile and set up a keystore if one does not exist.
   Keep using the same signing key for APK updates. For Google sign-in, register
   this key's SHA-1 and package `ph.edu.um.manoktek` in Google Cloud; see
   [Google sign-in setup](google-sign-in.md).

## Run and install

1. Push the workflow, Makefile, and download script to your GitHub repository.
2. Open **Actions > Build Android APK > Run workflow** and choose the branch.
3. When it succeeds, download `manoktek-android-apk-<run number>` under
   **Artifacts**, extract the ZIP, and open `manoktek.apk` on your Android phone.
4. Allow installation from the app you use to open the APK if Android asks.

This APK includes the JavaScript bundle and runs without Expo Go or Metro.
The `expo-build-properties` plugin in `app.json` disables Android release
minification and resource shrinking. SDK 58's optimized build lost reflected
module constructors; preserving those exposed a second native-context failure.
Keep optimization disabled until an optimized APK passes the launch check.
The tradeoff is a larger APK. See [Expo BuildProperties](https://docs.expo.dev/versions/v58.0.0/sdk/build-properties/).
Login and cloud data still require the configured Supabase backend. Building
does not deploy the backend (run the Supabase migrations separately). Bluetooth
pairing works in the built APK; see the Bluetooth section of the README.

The workflow runs manually so normal pushes and pull requests do not start
cloud builds. It does not publish a GitHub release or submit to Google Play.
Leave `existing_eas_build_id` empty for a new build. To retry emulator validation
after a runner failure, enter the completed EAS build ID from the previous run;
the workflow downloads and tests that exact APK without another cloud build.

## Run the same process locally

With Node.js 22.13 or newer, GNU Make, and EAS authentication available:

```sh
make install
make check
make apk
```

The output is `build/manoktek.apk`. The `build/` folder is ignored by Git.
With an Android emulator running and `adb` on your PATH, use `make smoke` to
check release startup. Set `ANDROID_SERIAL` to select a specific test emulator.
This check covers startup; login, IoT hardware, and Bluetooth require separate
testing. Failed launch logs and screen hierarchy are saved to `build/apk-launch.log`
and `build/apk-startup.xml` and attached to
failed workflow runs.
GNU Make is not installed by default on Windows. In PowerShell, you can run the
equivalent APK commands without Make:

```powershell
New-Item -ItemType Directory -Force build | Out-Null
npx.cmd eas-cli@latest build --platform android --profile preview --non-interactive --wait --json | Set-Content -Encoding utf8 build/android-build.json
if ($LASTEXITCODE -ne 0) { throw 'EAS build failed' }
node scripts/download-apk.mjs build/android-build.json build/manoktek.apk
```

For failures, open the EAS build URL in the workflow logs. Missing credentials
need the one-time interactive setup; missing backend configuration needs the
EAS `preview` environment updated followed by a new build.

References: [Expo CI builds](https://docs.expo.dev/build/building-on-ci/),
[APK profiles](https://docs.expo.dev/build-reference/apk/), and
[EAS environment variables](https://docs.expo.dev/eas/environment-variables/).

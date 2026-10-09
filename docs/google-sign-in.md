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
npx expo start --dev-client
```

Open the QR code in the installed **ManokTek** app. Tap Google sign-in, choose an
account, and confirm the app opens the account's dashboard. Sign out and repeat
to check account switching. Closing the account picker should leave you on login.

## iPhone

Use the same development profile with `--platform ios`, register the phone with
EAS, and provide `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`. The `iosUrlScheme` in
`app.json` must be the reversed iOS OAuth client ID. A physical-device iOS build
requires Apple signing credentials.

## Troubleshooting

- **Expo Go message:** launch the installed development build.
- **Android DEVELOPER_ERROR / code 10:** check the package name and build SHA-1 in
  the Android OAuth client.
- **Provider disabled / invalid audience:** check Supabase's Google provider and
  the Web client ID.
- **Configuration changed:** restart Metro after changing `.env`; rebuild after
  changing native plugins or the iOS URL scheme.

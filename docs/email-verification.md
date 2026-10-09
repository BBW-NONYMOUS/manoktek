# Mobile email confirmation

ManokTek sends signup confirmations back to `manoktek:///auth/callback`.
The native intent handler verifies the supplied session with Supabase before
opening the app's root route. Invalid or expired links open an explanation
without putting credentials into navigation history or application logs.

## Hosted Supabase configuration

In Authentication > URL Configuration, add this exact Redirect URL:

```text
manoktek:///auth/callback
```

For this mobile app, set Site URL to the same address instead of
`http://localhost:3000`. Preserve any existing redirect URLs needed by other
clients. Local `supabase/config.toml` settings do not change hosted settings.

The confirmation email template should use `{{ .ConfirmationURL }}`. If a custom
template constructs the verification URL itself, use `{{ .RedirectTo }}` for
its `redirect_to` value, rather than hardcoding localhost or `{{ .SiteURL }}`.

Previously sent emails retain their old destination. After correcting the hosted
settings, request a new confirmation email. An account whose email was already
confirmed can log in with its email and password without following the old link.

## Verification

Run `npm.cmd test -- --runInBand src/features/auth/__tests__/email-verification.test.ts`.
On a device with ManokTek installed, open a fresh signup confirmation from the
email app and confirm that ManokTek opens the dashboard. Opening
`manoktek:///auth/callback` without tokens should display an explanation with
a Log in button.

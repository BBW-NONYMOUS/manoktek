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

The link only opens ManokTek on a phone with an installed build (not Expo Go,
not a computer). So the app also accepts the code from the email: after Sign Up,
and from Login when the email is not confirmed yet, it opens "Confirm your
email", which verifies the code and can resend the email. For this, edit
Authentication > Email Templates > **Confirm signup** in the hosted project:

1. Set the subject to `Your ManokTek verification code`.
2. Replace the email body with all the HTML from
   [`supabase/templates/confirmation.html`](../supabase/templates/confirmation.html).
3. Save the template, then tap **Resend email** in the app to get a new message.

The template displays Supabase's `{{ .Token }}` as large, selectable plain text
without spaces between digits. In Gmail on a phone, press and hold the code,
copy it, return to ManokTek, and paste it into **Verification code**. Tap
**Confirm email** to complete registration. The app accepts 6- or 8-digit codes.
The email also retains the confirmation link for installed mobile builds.

The local configuration points at this same template. Local confirmations are
currently disabled; to test local confirmation emails, set
`auth.email.enable_confirmations = true` and restart local Supabase. Hosted
templates must be saved separately in the dashboard; changing this file does
not update the hosted project.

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

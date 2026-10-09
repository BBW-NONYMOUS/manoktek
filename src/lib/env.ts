/**
 * Public runtime configuration. Only the Supabase URL, the anon/publishable
 * key and public OAuth client IDs ship in the app bundle — never the
 * service-role key or an OAuth client secret.
 *
 * A configured backend is required to sign in and load farm data.
 */
export const env = {
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL ?? '',
  supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
  easProjectId: process.env.EXPO_PUBLIC_EAS_PROJECT_ID ?? '',
  /** Google sign-in: the WEB OAuth client ID (also used on Android). Public — the secret stays in Supabase. */
  googleWebClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? '',
  /** Google sign-in on iPhone only */
  googleIosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ?? '',
};

export const hasBackend = env.supabaseUrl.length > 0 && env.supabaseAnonKey.length > 0;

import { requireSupabase } from '@/lib/supabase';

export const EMAIL_VERIFICATION_REDIRECT = 'manoktek:///auth/callback';

/** Consume credentials before Router stores the URL in navigation history. */
export async function redirectEmailVerification(path: string): Promise<string> {
  let url: URL;
  try {
    url = new URL(path, 'manoktek:///');
  } catch {
    return path;
  }
  if (url.protocol !== 'manoktek:' || url.host || url.pathname !== '/auth/callback') return path;

  try {
    const params = new URLSearchParams(url.hash.slice(1));
    url.searchParams.forEach((value, key) => params.set(key, value));
    if (params.has('error') || params.has('error_code')) return '/auth/callback';
    // Password recovery uses the existing email + code flow, not this callback.
    if (params.has('type') && params.get('type') !== 'signup') return '/auth/callback';

    const auth = requireSupabase().auth;
    const code = params.get('code');
    
    const accessToken = params.get('access_token');
    const refreshToken = params.get('refresh_token');
    if (code) {
      const { error } = await auth.exchangeCodeForSession(code);
      if (error) return '/auth/callback';
    } else if (accessToken && refreshToken) {
      const { error } = await auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
      if (error) return '/auth/callback';
    } else {
      return '/auth/callback';
    }
    return '/';
  } catch {
    // Never include the original URL or credentials in logs or error routes.
    return '/auth/callback';
  }
}

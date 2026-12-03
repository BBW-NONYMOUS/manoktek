import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';

import { ApiError } from '@/data/api';
import { t } from '@/i18n';
import { env } from '@/lib/env';
import { requireSupabase } from '@/lib/supabase';

import { EMAIL_VERIFICATION_REDIRECT } from './email-verification';

type GoogleModule = typeof import('@react-native-google-signin/google-signin');

/**
 * `browser`: the native picker cannot work on this phone (no Google Play
 * services, e.g. Huawei) or this build's SHA-1 is not registered with Google,
 * so sign in through the browser instead (signInWithGoogleBrowser).
 */
export type GooglePick = { status: 'success'; idToken: string } | { status: 'cancelled' } | { status: 'browser' };

/**
 * Native Google account picker. It needs a development/production build: Expo
 * Go and the web cannot load the native module, so the button explains that
 * instead of crashing.
 */
export const googleAvailable =
  Platform.OS !== 'web' &&
  Constants.executionEnvironment !== ExecutionEnvironment.StoreClient &&
  env.googleWebClientId.length > 0;

export const googleUnavailableMessageKey =
  Constants.executionEnvironment === ExecutionEnvironment.StoreClient
    ? 'login.googleExpoGo'
    : Platform.OS === 'web'
      ? 'login.googleUnavailable'
      : 'login.googleConfig';

let loaded: GoogleModule | null = null;

/** Loaded on first use, so merely opening the login screen in Expo Go is safe. */
function google(): GoogleModule {
  if (!loaded) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const g: GoogleModule = require('@react-native-google-signin/google-signin');
    g.GoogleSignin.configure({
      // The ID token is issued for the WEB client; Supabase verifies it against that ID.
      webClientId: env.googleWebClientId,
      iosClientId: env.googleIosClientId || undefined,
    });
    loaded = g;
  }
  return loaded;
}

/** Show Google's "Choose an account" picker and return the ID token for Supabase. */
export async function pickGoogleAccount(): Promise<GooglePick> {
  const g = google();
  try {
    // No update dialog: phones without Play services (Huawei) use the browser instead.
    await g.GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: false });
    const res = await g.GoogleSignin.signIn();
    if (!g.isSuccessResponse(res)) return { status: 'cancelled' };
    if (!res.data.idToken) throw new ApiError(t('login.googleConfig'), 'google_config');
    return { status: 'success', idToken: res.data.idToken };
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if (g.isErrorWithCode(e)) {
      const code = String(e.code);
      if (code === g.statusCodes.SIGN_IN_CANCELLED || code === g.statusCodes.IN_PROGRESS)
        return { status: 'cancelled' };
      if (code === g.statusCodes.PLAY_SERVICES_NOT_AVAILABLE) return { status: 'browser' };
      // Android "DEVELOPER_ERROR" (10): this build's SHA-1 / package is not registered in Google Cloud.
      if (code === '10' || /DEVELOPER_ERROR/i.test(e.message ?? '')) return { status: 'browser' };
    }
    throw new ApiError(t('login.googleFailed'), 'google');
  }
}

/**
 * Google sign-in in the browser through Supabase. Works without Google Play
 * services. Supabase's Google provider needs the Web client secret, and the
 * Redirect URLs must allow manoktek:///auth/callback.
 */
export async function signInWithGoogleBrowser(): Promise<'success' | 'cancelled'> {
  const auth = requireSupabase().auth;
  const { data, error } = await auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: EMAIL_VERIFICATION_REDIRECT,
      skipBrowserRedirect: true,
      queryParams: { prompt: 'select_account' },
    },
  });
  if (error || !data.url) throw new ApiError(t('login.googleFailed'), 'google');

  // The server answers 400 (instead of sending us to Google) when the provider
  // has no client secret: say so here rather than showing raw JSON in the browser.
  let check: Response;
  try {
    check = await fetch(data.url);
  } catch {
    throw new ApiError(t('login.googleFailed'), 'google');
  }
  if (check.status >= 400) throw new ApiError(t('login.googleServerSetup'), 'google_config');

  // 'manoktek:' also catches the site URL Supabase falls back to for an unlisted redirect.
  const res = await WebBrowser.openAuthSessionAsync(data.url, 'manoktek:');
  if (res.type !== 'success') return 'cancelled';

  let params: URLSearchParams;
  try {
    const url = new URL(res.url);
    params = new URLSearchParams(url.hash.slice(1));
    url.searchParams.forEach((value, key) => params.set(key, value));
  } catch {
    throw new ApiError(t('login.googleFailed'), 'google');
  }
  if (params.has('error') || params.has('error_code')) throw new ApiError(t('login.googleFailed'), 'google');

  const code = params.get('code');
  const accessToken = params.get('access_token');
  const refreshToken = params.get('refresh_token');
  const { error: sessionError } = code
    ? await auth.exchangeCodeForSession(code)
    : accessToken && refreshToken
      ? await auth.setSession({ access_token: accessToken, refresh_token: refreshToken })
      : { error: new Error('no credentials') };
  if (sessionError) {
    // The deep-link handler may already have used these credentials.
    const { data: current } = await auth.getSession();
    if (!current.session) throw new ApiError(t('login.googleFailed'), 'google');
  }
  return 'success';
}

/** Forget the Google account on this phone, so the next person picks their own. */
export async function signOutGoogle(): Promise<void> {
  if (!googleAvailable) return;
  try {
    await google().GoogleSignin.signOut();
  } catch {
    // Not signed in with Google — nothing to forget.
  }
}

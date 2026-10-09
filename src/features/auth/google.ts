import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Platform } from 'react-native';

import { ApiError } from '@/data/api';
import { t } from '@/i18n';
import { env } from '@/lib/env';

type GoogleModule = typeof import('@react-native-google-signin/google-signin');

export type GooglePick = { status: 'success'; idToken: string } | { status: 'cancelled' };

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
    await g.GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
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
      if (code === g.statusCodes.PLAY_SERVICES_NOT_AVAILABLE)
        throw new ApiError(t('login.googlePlayServices'), 'google_play');
      // Android "DEVELOPER_ERROR" (10): this build's SHA-1 / package is not registered in Google Cloud.
      if (code === '10' || /DEVELOPER_ERROR/i.test(e.message ?? ''))
        throw new ApiError(t('login.googleConfig'), 'google_config');
    }
    throw new ApiError(t('login.googleFailed'), 'google');
  }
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

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { api, ApiError, type Profile } from '@/data';
import type { AuthSession, SignUpInput } from '@/data/api';
import { qk } from '@/data/query-keys';
import { pickGoogleAccount, signInWithGoogleBrowser, signOutGoogle } from '@/features/auth/google';
import { resetBle } from '@/features/ble/useBle';
import { unregisterPush } from '@/features/notifications/push';
import { t } from '@/i18n';
import { clearPersistedCache } from '@/lib/query';
import { usePreferences } from '@/store/preferences';
import { useSelection } from '@/store/selection';

type Status = 'loading' | 'signedOut' | 'signedIn';

interface AuthContextValue {
  status: Status;
  session: AuthSession | null;
  profile: Profile | null;
  isAdmin: boolean;
  /** Message to show on the login screen (e.g. account deactivated) */
  notice: string | null;
  signIn: (email: string, password: string) => Promise<void>;
  /** Google account picker (or the browser without Play services) → Supabase. Resolves quietly if the user closes it. */
  signInWithGoogle: () => Promise<void>;
  signUp: (input: SignUpInput) => Promise<void>;
  /** Confirm a new account with the code from its signup email, then sign in. */
  verifyEmail: (email: string, code: string) => Promise<void>;
  signOut: () => Promise<void>;
  clearNotice: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Session + profile. A user whose profile is deactivated is signed out
 * immediately (checked on launch, on every foreground, and every 5 minutes),
 * matching the server, which also bans them in Supabase Auth.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<AuthSession | null | undefined>(undefined);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    api
      .getSession()
      .then((s) => mounted && setSession(s))
      .catch(() => mounted && setSession(null));
    const off = api.onAuthChange((s) => setSession(s));
    return () => {
      mounted = false;
      off();
    };
  }, []);

  const profileQuery = useQuery({
    queryKey: [...qk.profile, session?.userId],
    queryFn: () => api.getMyProfile(),
    enabled: !!session,
    refetchInterval: 5 * 60_000,
    staleTime: 60_000,
  });

  const signOut = useCallback(async () => {
    // First, so no Bluetooth window is queued after this user's local data is wiped.
    await resetBle().catch(() => undefined);
    await unregisterPush();
    await signOutGoogle();
    await api.signOut().catch(() => undefined);
    setSession(null);
    queryClient.clear();
    await clearPersistedCache().catch(() => undefined);
    useSelection.getState().reset();
  }, [queryClient]);

  // Signed out by the server (session expired or revoked) instead of the Sign out
  // button: the previous user's cached data and Bluetooth link must still go.
  const lastUserId = useRef<string | null>(null);
  useEffect(() => {
    if (session === undefined) return;
    const userId = session?.userId ?? null;
    const previous = lastUserId.current;
    lastUserId.current = userId;
    if (!previous || previous === userId) return;
    void resetBle().catch(() => undefined);
    queryClient.clear();
    void clearPersistedCache().catch(() => undefined);
    useSelection.getState().reset();
  }, [session, queryClient]);

  // Deactivated (or deleted) account → sign out with an explanation.
  useEffect(() => {
    const p = profileQuery.data;
    const err = profileQuery.error;
    const gone = err instanceof ApiError && (err.code === 'PGRST116' || err.code === 'auth');
    if ((p && !p.is_active) || gone) {
      void Promise.resolve().then(async () => {
        await signOut();
        setNotice(t('auth.deactivated'));
      });
    }
  }, [profileQuery.data, profileQuery.error, signOut]);

  const signIn = useCallback(async (email: string, password: string) => {
    setNotice(null);
    await api.signIn(email, password);
    const s = await api.getSession();
    setSession(s);
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setNotice(null);
    const pick = await pickGoogleAccount();
    if (pick.status === 'cancelled') return;
    if (pick.status === 'browser') {
      if ((await signInWithGoogleBrowser()) === 'cancelled') return;
    } else {
      await api.signInWithGoogle(pick.idToken);
    }
    setSession(await api.getSession());
  }, []);

  const signUp = useCallback(async (input: SignUpInput) => {
    setNotice(null);
    await api.signUp(input);
    setSession(await api.getSession());
  }, []);

  const verifyEmail = useCallback(async (email: string, code: string) => {
    setNotice(null);
    await api.verifySignupCode(email, code);
    setSession(await api.getSession());
  }, []);

  // Remember who signed in on this phone for the "Welcome back" login.
  useEffect(() => {
    const p = profileQuery.data;
    if (p?.is_active) usePreferences.getState().setLastAccount({ email: p.email, name: p.full_name || p.username });
  }, [profileQuery.data]);

  const value = useMemo<AuthContextValue>(() => {
    const profile = profileQuery.data ?? null;
    let status: Status;
    if (session === undefined) status = 'loading';
    else if (session === null) status = 'signedOut';
    // Wait for the profile so role-based routing is correct on first render,
    // but don't block forever offline: fall through once the query settles or
    // is paused waiting for internet (first launch offline, nothing saved yet).
    else if (!profile && profileQuery.isPending && profileQuery.fetchStatus !== 'paused') status = 'loading';
    else status = 'signedIn';
    return {
      status,
      session: session ?? null,
      profile,
      isAdmin: profile?.role === 'admin' && profile.is_active,
      notice,
      signIn,
      signInWithGoogle,
      signUp,
      verifyEmail,
      signOut,
      clearNotice: () => setNotice(null),
    };
  }, [
    session,
    profileQuery.data,
    profileQuery.isPending,
    profileQuery.fetchStatus,
    notice,
    signIn,
    signInWithGoogle,
    signUp,
    verifyEmail,
    signOut,
  ]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

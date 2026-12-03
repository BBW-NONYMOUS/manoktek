import { ApiError } from '@/data/api';

import { pickGoogleAccount, signInWithGoogleBrowser } from '../google';

const mockSignIn = jest.fn();
const mockHasPlayServices = jest.fn();
const mockConfigure = jest.fn();

jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: {
    configure: (...a: unknown[]) => mockConfigure(...a),
    hasPlayServices: (...a: unknown[]) => mockHasPlayServices(...a),
    signIn: (...a: unknown[]) => mockSignIn(...a),
    signOut: jest.fn(),
  },
  isSuccessResponse: (r: { type: string }) => r.type === 'success',
  isErrorWithCode: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
  statusCodes: {
    SIGN_IN_CANCELLED: 'SIGN_IN_CANCELLED',
    IN_PROGRESS: 'IN_PROGRESS',
    PLAY_SERVICES_NOT_AVAILABLE: 'PLAY_SERVICES_NOT_AVAILABLE',
  },
}));

const mockSignInWithOAuth = jest.fn();
const mockSetSession = jest.fn();
const mockGetSession = jest.fn();
jest.mock('@/lib/supabase', () => ({
  requireSupabase: () => ({
    auth: {
      signInWithOAuth: (...a: unknown[]) => mockSignInWithOAuth(...a),
      setSession: (...a: unknown[]) => mockSetSession(...a),
      exchangeCodeForSession: jest.fn(),
      getSession: (...a: unknown[]) => mockGetSession(...a),
    },
  }),
}));

const mockOpenAuthSession = jest.fn();
jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: (...a: unknown[]) => mockOpenAuthSession(...a) }));

const nativeError = (code: string, message = '') => Object.assign(new Error(message), { code });

describe('pickGoogleAccount', () => {
  beforeEach(() => {
    mockSignIn.mockReset();
    mockHasPlayServices.mockReset().mockResolvedValue(true);
  });

  it('returns the ID token of the chosen account', async () => {
    mockSignIn.mockResolvedValue({ type: 'success', data: { idToken: 'tok-123', user: { email: 'ana@gmail.com' } } });
    await expect(pickGoogleAccount()).resolves.toEqual({ status: 'success', idToken: 'tok-123' });
    expect(mockConfigure).toHaveBeenCalledTimes(1);
  });

  it('closing the picker is not an error', async () => {
    mockSignIn.mockResolvedValue({ type: 'cancelled', data: null });
    await expect(pickGoogleAccount()).resolves.toEqual({ status: 'cancelled' });

    mockSignIn.mockRejectedValue(nativeError('SIGN_IN_CANCELLED'));
    await expect(pickGoogleAccount()).resolves.toEqual({ status: 'cancelled' });
  });

  it('uses the browser on phones without Google Play services (e.g. Huawei)', async () => {
    mockHasPlayServices.mockRejectedValue(nativeError('PLAY_SERVICES_NOT_AVAILABLE'));
    await expect(pickGoogleAccount()).resolves.toEqual({ status: 'browser' });
    expect(mockSignIn).not.toHaveBeenCalled();
  });

  it('uses the browser when this build is not registered (Android DEVELOPER_ERROR / SHA-1 mismatch)', async () => {
    mockSignIn.mockRejectedValue(nativeError('10', 'DEVELOPER_ERROR'));
    await expect(pickGoogleAccount()).resolves.toEqual({ status: 'browser' });
  });

  it('a success without an ID token means the web client ID is wrong', async () => {
    mockSignIn.mockResolvedValue({ type: 'success', data: { idToken: null } });
    await expect(pickGoogleAccount()).rejects.toMatchObject({ code: 'google_config' });
  });

  it('anything else is a plain failure', async () => {
    mockSignIn.mockRejectedValue(new Error('boom'));
    await expect(pickGoogleAccount()).rejects.toMatchObject({ code: 'google' });
  });
});

describe('signInWithGoogleBrowser', () => {
  const authUrl = 'https://example.supabase.co/auth/v1/authorize?provider=google';
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    mockSignInWithOAuth.mockReset().mockResolvedValue({ data: { url: authUrl }, error: null });
    mockSetSession.mockReset().mockResolvedValue({ error: null });
    mockGetSession.mockReset().mockResolvedValue({ data: { session: null } });
    mockOpenAuthSession.mockReset();
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ status: 200 } as Response);
  });

  afterEach(() => fetchSpy.mockRestore());

  it('opens Supabase Google sign-in and stores the returned session', async () => {
    mockOpenAuthSession.mockResolvedValue({
      type: 'success',
      url: 'manoktek:///auth/callback#access_token=acc&refresh_token=ref&token_type=bearer',
    });
    await expect(signInWithGoogleBrowser()).resolves.toBe('success');
    expect(mockSignInWithOAuth).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'google',
        options: expect.objectContaining({ redirectTo: 'manoktek:///auth/callback', skipBrowserRedirect: true }),
      }),
    );
    expect(mockOpenAuthSession).toHaveBeenCalledWith(authUrl, 'manoktek:');
    expect(mockSetSession).toHaveBeenCalledWith({ access_token: 'acc', refresh_token: 'ref' });
  });

  it('closing the browser is not an error', async () => {
    mockOpenAuthSession.mockResolvedValue({ type: 'cancel' });
    await expect(signInWithGoogleBrowser()).resolves.toBe('cancelled');
    expect(mockSetSession).not.toHaveBeenCalled();
  });

  it('explains a server without the Google client secret instead of opening the browser', async () => {
    fetchSpy.mockResolvedValue({ status: 400 } as Response);
    await expect(signInWithGoogleBrowser()).rejects.toMatchObject({ code: 'google_config' });
    expect(mockOpenAuthSession).not.toHaveBeenCalled();
  });

  it('reports an error returned by Google or Supabase', async () => {
    mockOpenAuthSession.mockResolvedValue({ type: 'success', url: 'manoktek:///auth/callback#error=access_denied' });
    const err = await signInWithGoogleBrowser().catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(mockSetSession).not.toHaveBeenCalled();
  });

  it('accepts a session the deep-link handler already stored', async () => {
    mockOpenAuthSession.mockResolvedValue({
      type: 'success',
      url: 'manoktek:///auth/callback#access_token=acc&refresh_token=ref',
    });
    mockSetSession.mockResolvedValue({ error: new Error('Refresh token already used') });
    mockGetSession.mockResolvedValue({ data: { session: { access_token: 'acc' } } });
    await expect(signInWithGoogleBrowser()).resolves.toBe('success');
  });
});

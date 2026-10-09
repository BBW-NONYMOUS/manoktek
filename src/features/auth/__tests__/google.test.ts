import { ApiError } from '@/data/api';

import { pickGoogleAccount } from '../google';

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

  it('explains a missing Google Play services', async () => {
    mockHasPlayServices.mockRejectedValue(nativeError('PLAY_SERVICES_NOT_AVAILABLE'));
    await expect(pickGoogleAccount()).rejects.toMatchObject({ code: 'google_play' });
  });

  it('reports an unregistered build (Android DEVELOPER_ERROR / SHA-1 mismatch) as a setup problem', async () => {
    mockSignIn.mockRejectedValue(nativeError('10', 'DEVELOPER_ERROR'));
    const err = await pickGoogleAccount().catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe('google_config');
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

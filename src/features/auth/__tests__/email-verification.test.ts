import { redirectEmailVerification } from '../email-verification';

const mockSetSession = jest.fn();
const mockExchangeCode = jest.fn();

jest.mock('@/lib/supabase', () => ({
  requireSupabase: () => ({
    auth: { setSession: mockSetSession, exchangeCodeForSession: mockExchangeCode },
  }),
}));

describe('email verification callback', () => {
  beforeEach(() => {
    mockSetSession.mockReset().mockResolvedValue({ error: null });
    mockExchangeCode.mockReset().mockResolvedValue({ error: null });
  });

  it('consumes fragment tokens and returns a route without credentials', async () => {
    const route = await redirectEmailVerification(
      'manoktek:///auth/callback#access_token=test-access&refresh_token=test-refresh&type=signup',
    );
    expect(mockSetSession).toHaveBeenCalledWith({ access_token: 'test-access', refresh_token: 'test-refresh' });
    expect(route).toBe('/');
  });

  it('exchanges PKCE codes', async () => {
    expect(await redirectEmailVerification('manoktek:///auth/callback?code=test-code')).toBe('/');
    expect(mockExchangeCode).toHaveBeenCalledWith('test-code');
  });

  it.each([
    'manoktek:///auth/callback#access_token=test-access',
    'manoktek:///auth/callback#error_code=otp_expired',
    'manoktek:///auth/callback#access_token=test-access&refresh_token=test-refresh&type=recovery',
  ])('rejects incomplete, expired, and recovery links without establishing a session', async (url) => {
    expect(await redirectEmailVerification(url)).toBe('/auth/callback');
    expect(mockSetSession).not.toHaveBeenCalled();
    expect(mockExchangeCode).not.toHaveBeenCalled();
  });

  it('keeps unverified credentials out of error routes', async () => {
    mockSetSession.mockResolvedValue({ error: new Error('Invalid token') });
    expect(
      await redirectEmailVerification('manoktek:///auth/callback#access_token=test-access&refresh_token=test-refresh'),
    ).toBe('/auth/callback');
  });

  it.each(['/login', 'manoktek:///alert/17', 'https://example.com/auth/callback?code=foreign'])(
    'preserves unrelated links',
    async (url) => {
      expect(await redirectEmailVerification(url)).toBe(url);
      expect(mockSetSession).not.toHaveBeenCalled();
      expect(mockExchangeCode).not.toHaveBeenCalled();
    },
  );
});

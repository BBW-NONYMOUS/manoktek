import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import VerifyEmailScreen from '../../../../app/(auth)/verify-email';

jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- native safe area test fixture
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('expo-router', () => ({
  router: { replace: jest.fn() },
  useLocalSearchParams: () => ({ email: 'tester@example.com' }),
}));

const mockVerify = jest.fn();
const mockResend = jest.fn();
jest.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({ verifyEmail: (...args: unknown[]) => mockVerify(...args) }),
}));
jest.mock('@/data', () => ({
  api: { resendSignupConfirmation: (...args: unknown[]) => mockResend(...args) },
  ApiError: class extends Error {},
}));

beforeEach(() => {
  mockVerify.mockReset().mockResolvedValue(undefined);
  mockResend.mockReset().mockResolvedValue(undefined);
});

it('confirms the email from the sign-up screen with the emailed code', async () => {
  render(<VerifyEmailScreen />);
  fireEvent.changeText(screen.getByLabelText('Verification code'), '123456');
  fireEvent.press(screen.getByRole('button', { name: 'Confirm email' }));
  await waitFor(() => expect(mockVerify).toHaveBeenCalledWith('tester@example.com', '123456'));
});

it('rejects an incomplete code before contacting the backend', async () => {
  render(<VerifyEmailScreen />);
  fireEvent.changeText(screen.getByLabelText('Verification code'), '12345');
  fireEvent.press(screen.getByRole('button', { name: 'Confirm email' }));
  expect(await screen.findByText('Enter the 6- or 8-digit code from your email')).toBeTruthy();
  expect(mockVerify).not.toHaveBeenCalled();
});

it('resends the confirmation email', async () => {
  render(<VerifyEmailScreen />);
  fireEvent.press(screen.getByRole('button', { name: 'Resend email' }));
  await waitFor(() => expect(mockResend).toHaveBeenCalledWith('tester@example.com'));
  expect(await screen.findByText('We sent a new email. Check your inbox and spam folder.')).toBeTruthy();
});

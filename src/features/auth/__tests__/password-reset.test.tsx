import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import ForgotPasswordScreen from '../../../../app/(auth)/forgot-password';

jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- native safe area test fixture
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('expo-router', () => ({ router: { replace: jest.fn(), back: jest.fn() } }));

const mockSendCode = jest.fn();
const mockReset = jest.fn();
jest.mock('@/data', () => ({
  api: {
    sendPasswordResetCode: (...args: unknown[]) => mockSendCode(...args),
    resetPasswordWithCode: (...args: unknown[]) => mockReset(...args),
  },
  ApiError: class extends Error {},
}));

beforeEach(() => {
  mockSendCode.mockReset().mockResolvedValue(undefined);
  mockReset.mockReset().mockResolvedValue(undefined);
});

async function enterResetForm() {
  render(<ForgotPasswordScreen />);
  fireEvent.changeText(screen.getByLabelText('Email'), 'tester@example.com');
  fireEvent.press(screen.getByRole('button', { name: 'Send code' }));
  await screen.findByLabelText('Verification code');
  fireEvent.changeText(screen.getByLabelText('New password'), 'long-test-password');
}

it.each(['123456', '12345678'])('submits the full emailed code %s', async (code) => {
  await enterResetForm();
  fireEvent.changeText(screen.getByLabelText('Verification code'), code);
  fireEvent.press(screen.getByRole('button', { name: 'Set new password' }));
  await waitFor(() => expect(mockReset).toHaveBeenCalledWith('tester@example.com', code, 'long-test-password'));
  expect(await screen.findByText('Password changed. You can log in now.')).toBeTruthy();
});

it('rejects an incomplete code before contacting the backend', async () => {
  await enterResetForm();
  fireEvent.changeText(screen.getByLabelText('Verification code'), '12345');
  fireEvent.press(screen.getByRole('button', { name: 'Set new password' }));
  expect(await screen.findByText('Enter the 6- or 8-digit code from your email')).toBeTruthy();
  expect(mockReset).not.toHaveBeenCalled();
});

import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';

import { ApiError } from '@/data/api';

import LoginScreen from '../../../../app/(auth)/login';

jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- jest.mock factories must use require
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  Link: ({ children }: { children: unknown }) => children,
}));

const mockAuth = { signIn: jest.fn(), signInWithGoogle: jest.fn(), notice: null as string | null };
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => mockAuth }));

const mockGoogle = { googleAvailable: true, messageKey: 'login.googleExpoGo' };
jest.mock('@/features/auth/google', () => ({
  get googleAvailable() {
    return mockGoogle.googleAvailable;
  },
  get googleUnavailableMessageKey() {
    return mockGoogle.messageKey;
  },
}));

beforeEach(() => {
  mockAuth.signInWithGoogle.mockReset();
  mockGoogle.googleAvailable = true;
});

const pressGoogle = () => fireEvent.press(screen.getByRole('button', { name: 'Sign in to Google' }));

describe('Login: Sign in to Google', () => {
  it('opens the Google account picker', async () => {
    mockAuth.signInWithGoogle.mockResolvedValue(undefined);
    render(<LoginScreen />);
    pressGoogle();
    await waitFor(() => expect(mockAuth.signInWithGoogle).toHaveBeenCalledTimes(1));
  });

  it('shows a plain-language error on the screen', async () => {
    mockAuth.signInWithGoogle.mockRejectedValue(
      new ApiError('This account has been deactivated. Please contact your administrator.', 'inactive'),
    );
    render(<LoginScreen />);
    pressGoogle();
    expect(
      await screen.findByText('This account has been deactivated. Please contact your administrator.'),
    ).toBeTruthy();
  });

  it('in Expo Go / web it explains instead of crashing', () => {
    mockGoogle.googleAvailable = false;
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    render(<LoginScreen />);
    pressGoogle();
    expect(alert).toHaveBeenCalledWith('Sign in to Google', expect.stringContaining('cannot run inside Expo Go'));
    expect(mockAuth.signInWithGoogle).not.toHaveBeenCalled();
  });
});

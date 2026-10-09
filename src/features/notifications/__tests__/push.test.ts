import { registerForPush, setupNotificationChannels } from '../push';

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { executionEnvironment: 'storeClient' },
  ExecutionEnvironment: { StoreClient: 'storeClient' },
}));
jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('expo-device', () => ({ isDevice: true }));
jest.mock('expo-haptics', () => ({}));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/data', () => ({ api: {} }));
jest.mock('@/lib/env', () => ({ env: {}, hasBackend: true }));
jest.mock('@/i18n', () => ({ t: (key: string) => key }));
jest.mock('@/store/preferences', () => ({ usePreferences: {} }));
jest.mock('expo-notifications', () => {
  throw new Error('Android Expo Go must not load remote notifications');
});

describe('notifications in Android Expo Go', () => {
  it('loads the auth dependency without importing the unsupported native module', async () => {
    await expect(setupNotificationChannels()).resolves.toBeUndefined();
  });

  it('does not request push permissions or tokens on a personal phone', async () => {
    await expect(registerForPush()).resolves.toBeNull();
  });
});

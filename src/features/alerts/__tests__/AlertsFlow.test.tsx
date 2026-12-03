/**
 * Recent Notifications › "View all notification" › Alerts › an alert, for a
 * sensor connected directly over Bluetooth (alerts saved on this phone) next
 * to server alerts.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';

import type { AlertWithNode } from '@/data/types';

import AlertsScreen from '../../../../app/(operator)/alerts';
import AlertDetailScreen from '../../../../app/(operator)/alert/[id]';
import { useLocalAlertStore } from '../local-alerts';
import { NotificationsSheet } from '../NotificationsSheet';
import type { RiskEvent } from '../risk-events';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- jest.mock factories cannot use imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- native safe area test fixture
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('@shopify/flash-list', () => ({
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- jest.mock factories cannot use imports
  FlashList: require('react-native').FlatList,
}));
const mockPush = jest.fn();
let mockParams: { id: string } = { id: '0' };
jest.mock('expo-router', () => ({
  router: { push: (...a: unknown[]) => mockPush(...a) },
  useLocalSearchParams: () => mockParams,
}));
const mockServer: AlertWithNode[] = [];
const mockAckServer = jest.fn(async (_id: number) => undefined);
jest.mock('@/data', () => ({
  api: {
    getAlerts: jest.fn(async () => mockServer),
    getAlert: jest.fn(async (id: number) => mockServer.find((a) => a.id === id) ?? null),
    acknowledgeAlert: (id: number) => mockAckServer(id),
  },
  ApiError: class ApiError extends Error {},
}));
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { userId: 'u1' } }) }));
jest.mock('@/features/dashboard/hooks', () => ({
  useNodeStatuses: () => ({ data: [] }),
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- jest.mock factories cannot use imports
  useThresholds: () => ({ data: require('@/shared/risk').DEFAULT_THRESHOLDS }),
}));
jest.mock('@/features/ble/useBle', () => ({
  useBle: () => ({
    pairing: { deviceId: null, peripheralId: 'AA:BB' },
    state: 'idle',
    lastSample: null,
    lastSampleAt: null,
  }),
}));

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

const directEvent: RiskEvent = {
  key: 'direct:AA:BB:temperature',
  alertIds: [],
  deviceId: 'direct:AA:BB',
  alertType: 'health',
  parameter: 'temperature',
  level: 'high',
  direction: 'high',
  value: 36.5,
  belowDetection: false,
  estimated: false,
  isCritical: false,
  message: null,
  location: null,
  houseName: 'Bluetooth sensor',
  detectedAt: minutesAgo(5),
};

const serverAlert = (over: Partial<AlertWithNode> = {}): AlertWithNode => ({
  id: 7,
  device_id: 'dev-1',
  user_id: 'u1',
  dht_reading_id: null,
  ammonia_reading_id: null,
  parameter: null,
  risk_level: 'moderate',
  alert_type: 'device',
  is_critical: false,
  observed_value: null,
  message: 'Sensor node is offline.',
  status: 'unread',
  device_ref: null,
  pushed_at: null,
  acknowledged_at: null,
  acknowledged_by: null,
  created_at: minutesAgo(30),
  updated_at: minutesAgo(30),
  node_location: 'rear',
  device_name: 'node-1',
  house_name: 'Bahay 1',
  ...over,
});

let client: QueryClient;
const wrap = (ui: ReactElement) => <QueryClientProvider client={client}>{ui}</QueryClientProvider>;
let localId = 0;

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } },
  });
  mockServer.splice(0, mockServer.length, serverAlert());
  useLocalAlertStore.setState({ alerts: [], lastId: 0 });
  localId = useLocalAlertStore.getState().add(directEvent, 'u1', 'High risk — Too hot (36.5 °C)');
  jest.clearAllMocks();
});

afterEach(() => client.clear());

it('Recent Notifications counts both alerts, shows the newest, and "View all notification" opens Alerts', async () => {
  render(wrap(<NotificationsSheet />));
  await waitFor(() => expect(screen.getByLabelText('Recent Notifications, 2 new alerts')).toBeTruthy());
  fireEvent.press(screen.getByLabelText('Recent Notifications, 2 new alerts'));
  expect(screen.getByText(/Too hot \(36\.5 °C\)/)).toBeTruthy();
  expect(screen.getByText(/Sensor node is offline/)).toBeTruthy();
  fireEvent.press(screen.getByText('View all notification'));
  expect(mockPush).toHaveBeenCalledWith('/alerts');
});

it('Alerts lists phone and server alerts, filters them, opens and marks them as seen', async () => {
  render(wrap(<AlertsScreen />));
  await waitFor(() => expect(screen.getByText('Sensor node is offline.')).toBeTruthy());
  expect(screen.getByText('High risk — Too hot (36.5 °C)')).toBeTruthy();

  fireEvent.press(screen.getByRole('tab', { name: 'Health' }));
  expect(screen.queryByText('Sensor node is offline.')).toBeNull();
  expect(screen.getByText('High risk — Too hot (36.5 °C)')).toBeTruthy();

  fireEvent.press(screen.getByRole('tab', { name: 'Device' }));
  expect(screen.queryByText('High risk — Too hot (36.5 °C)')).toBeNull();
  expect(screen.getByText('Sensor node is offline.')).toBeTruthy();

  fireEvent.press(screen.getByRole('tab', { name: 'All' }));
  fireEvent.press(screen.getByText('High risk — Too hot (36.5 °C)'));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/alert/[id]', params: { id: String(localId) } });

  // Mark as seen: the phone alert is updated on the phone, the server one through the API.
  const [first, second] = screen.getAllByRole('button', { name: 'Mark as seen' });
  await act(async () => fireEvent.press(first));
  await act(async () => fireEvent.press(second));
  expect(useLocalAlertStore.getState().alerts[0].status).toBe('acknowledged');
  expect(mockAckServer).toHaveBeenCalledWith(7);
  expect(mockAckServer).not.toHaveBeenCalledWith(localId);
});

it('the detail of a phone alert shows what happened and what to do', async () => {
  mockParams = { id: String(localId) };
  render(wrap(<AlertDetailScreen />));
  await waitFor(() => expect(screen.getByText('High risk — Too hot (36.5 °C)')).toBeTruthy());
  expect(screen.getByText('Bluetooth sensor')).toBeTruthy();
  expect(screen.getByText('What to do')).toBeTruthy();
});

it('with no alerts at all, Alerts says so', async () => {
  mockServer.splice(0, mockServer.length);
  useLocalAlertStore.setState({ alerts: [], lastId: 0 });
  render(wrap(<AlertsScreen />));
  await waitFor(() => expect(screen.getByText('No alerts')).toBeTruthy());
});

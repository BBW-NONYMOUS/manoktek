import { fireEvent, render, screen } from '@testing-library/react-native';

import BluetoothScreen from '../../../../app/(operator)/bluetooth';
import type { LinkSnapshot } from '../link';

jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- native safe area test fixture
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

const snapshot = (over: Partial<LinkSnapshot> = {}): LinkSnapshot => ({
  state: 'idle',
  found: [],
  lastSample: null,
  lastSampleAt: null,
  windowCount: 0,
  badMessages: 0,
  wrongNode: 0,
  uploadError: null,
  ...over,
});

const mockBle = {
  snap: snapshot(),
  pairing: null as null | { deviceId: string; peripheralId: string; serial: string | null },
  startScan: jest.fn(),
  stopScan: jest.fn(),
  pairAndConnect: jest.fn(),
  connect: jest.fn(),
  disconnect: jest.fn(),
  forget: jest.fn(),
};
jest.mock('@/features/ble/useBle', () => ({
  useBle: () => ({ ...mockBle.snap, ...mockBle, pairing: mockBle.pairing }),
}));

jest.mock('@/features/dashboard/hooks', () => ({
  useNodeStatuses: () => ({
    data: [{ device_id: 'd1', device_name: 'node-1', house_name: 'Bahay 1', node_location: 'center' }],
  }),
}));
jest.mock('@/features/admin/hooks', () => ({
  useAllDevices: () => ({ data: [{ id: 'd1', device_name: 'node-1', serial_id: 'MANOKTEK-ESP32-001' }] }),
}));
jest.mock('@/offline/status', () => ({
  useSyncStatus: (sel: (s: { pending: number }) => unknown) => sel({ pending: 3 }),
}));

beforeEach(() => {
  mockBle.snap = snapshot();
  mockBle.pairing = null;
  jest.clearAllMocks();
});

it('not paired: offers a scan', () => {
  render(<BluetoothScreen />);
  fireEvent.press(screen.getByRole('button', { name: 'Scan for sensor' }));
  expect(mockBle.startScan).toHaveBeenCalled();
});

it('a found sensor is paired to the chosen node', () => {
  const node = { peripheralId: 'AA:BB', name: 'MANOKTEK_ESP32', rssi: -50 };
  mockBle.snap = snapshot({ found: [node] });
  render(<BluetoothScreen />);
  fireEvent.press(screen.getByText('MANOKTEK_ESP32'));
  expect(screen.getByText('Which node is this?')).toBeTruthy();
  fireEvent.press(screen.getByText('node-1 · Bahay 1'));
  expect(mockBle.pairAndConnect).toHaveBeenCalledWith(node, 'd1', 'MANOKTEK-ESP32-001');
});

it('connected: shows the status and this window’s samples', () => {
  mockBle.pairing = { deviceId: 'd1', peripheralId: 'AA:BB', serial: null };
  mockBle.snap = snapshot({
    state: 'connected',
    windowCount: 12,
    lastSample: { serial: null, temperature: 28.5, humidity: 65.2, ammonia: 12.4 },
    lastSampleAt: Date.now(),
  });
  render(<BluetoothScreen />);
  expect(screen.getByText('Connected')).toBeTruthy();
  expect(screen.getByText('12 of 30 samples this 5 minutes')).toBeTruthy();
  expect(screen.getByText('3 waiting to sync')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Disconnect' }));
  expect(mockBle.disconnect).toHaveBeenCalled();
});

it('permission refused: explains and links to settings', () => {
  mockBle.snap = snapshot({ state: 'permission_denied' });
  render(<BluetoothScreen />);
  expect(screen.getByText('Allow Bluetooth permission to connect.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Open settings' })).toBeTruthy();
});

it('no Bluetooth (web, Expo Go, unsupported phone): says so without blaming the web', () => {
  mockBle.snap = snapshot({ state: 'unavailable' });
  render(<BluetoothScreen />);
  expect(screen.getByText('Bluetooth is not available in this version of the app or on this device.')).toBeTruthy();
});

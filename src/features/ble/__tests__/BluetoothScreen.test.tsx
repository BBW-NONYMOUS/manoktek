import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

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
  recentSamples: [],
  localRecords: [],
  ...over,
});

const mockBle = {
  snap: snapshot(),
  pairing: null as null | { deviceId: string | null; peripheralId: string; serial: string | null },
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
  useThresholds: () => ({ data: undefined }),
  useNodeStatuses: () => ({
    data: [{ device_id: 'd1', device_name: 'node-1', house_name: 'Bahay 1', node_location: 'center' }],
  }),
}));
const mockDevices = {
  data: [{ id: 'd1', device_name: 'node-1', serial_id: 'MANOKTEK-ESP32-001' as string | null }],
};
jest.mock('@/features/admin/hooks', () => ({
  useAllDevices: () => mockDevices,
}));
const mockAuth = { profile: { id: 'u1' }, isAdmin: false };
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => mockAuth }));
const mockRegister = jest.fn();
jest.mock('@/features/ble/register', () => ({
  registerBleNode: (...a: unknown[]) => mockRegister(...a),
}));
jest.mock('@/offline/status', () => ({
  useSyncStatus: (sel: (s: { pending: number }) => unknown) => sel({ pending: 3 }),
}));

beforeEach(() => {
  mockBle.snap = snapshot();
  mockBle.pairing = null;
  mockAuth.isAdmin = false;
  mockDevices.data = [{ id: 'd1', device_name: 'node-1', serial_id: 'MANOKTEK-ESP32-001' }];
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

it('admin: registers an unregistered ESP32 so its readings go to the database', async () => {
  const node = { peripheralId: 'AA:BB', name: 'MANOKTEK_ESP32', rssi: -50 };
  mockBle.snap = snapshot({ found: [node] });
  mockDevices.data = [{ id: 'd1', device_name: 'node-1', serial_id: null }];
  mockAuth.isAdmin = true;
  mockRegister.mockResolvedValue({ id: 'd9' });
  render(<BluetoothScreen />);
  fireEvent.press(screen.getByText('MANOKTEK_ESP32'));
  fireEvent.press(screen.getByRole('button', { name: 'Register this ESP32 and save to the database' }));
  await waitFor(() => expect(mockBle.pairAndConnect).toHaveBeenCalledWith(node, 'd9', 'MANOKTEK-ESP32-001'));
  expect(mockRegister).toHaveBeenCalledWith('MANOKTEK-ESP32-001', 'u1');
});

it('operator: explains that an administrator must register the ESP32 for database sync', () => {
  const node = { peripheralId: 'AA:BB', name: 'MANOKTEK_ESP32', rssi: -50 };
  mockBle.snap = snapshot({ found: [node] });
  mockDevices.data = [{ id: 'd1', device_name: 'node-1', serial_id: null }];
  render(<BluetoothScreen />);
  fireEvent.press(screen.getByText('MANOKTEK_ESP32'));
  expect(screen.getByText(/ask an administrator to register serial MANOKTEK-ESP32-001/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Register this ESP32 and save to the database' })).toBeNull();
});

it('connects directly without choosing a registered house or node', () => {
  const node = { peripheralId: 'AA:BB', name: 'MANOKTEK_ESP32', rssi: -50 };
  mockBle.snap = snapshot({ found: [node] });
  render(<BluetoothScreen />);
  fireEvent.press(screen.getByText('MANOKTEK_ESP32'));
  fireEvent.press(screen.getByRole('button', { name: 'Connect for live readings' }));
  expect(mockBle.pairAndConnect).toHaveBeenCalledWith(node, null, null);
});

it('shows a direct connection and local record count instead of claiming cloud sync', () => {
  mockBle.pairing = { deviceId: null, peripheralId: 'AA:BB', serial: null };
  mockBle.snap = snapshot({ state: 'connected' });
  render(<BluetoothScreen />);
  expect(screen.getByText('Connected')).toBeTruthy();
  expect(screen.getByText('0 records saved on this phone')).toBeTruthy();
  expect(screen.queryByText('3 waiting to sync')).toBeNull();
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

it('shows the ammonia value with its uncalibrated test-estimate warning', () => {
  mockBle.pairing = { deviceId: null, peripheralId: 'AA:BB', serial: null };
  mockBle.snap = snapshot({
    state: 'connected',
    lastSample: {
      serial: null,
      temperature: 29,
      humidity: 65,
      ammonia: 96.43,
      ammoniaEstimated: true,
      ammoniaRawAdc: 205,
    },
  });
  render(<BluetoothScreen />);
  expect(screen.getByText(/96\.43 ppm/)).toBeTruthy();
  expect(screen.getByText(/test estimate \(raw 205\/4095\)/)).toBeTruthy();
  expect(screen.getByText(/ppm accuracy needs sensor calibration/)).toBeTruthy();
});

it('shows the live raw signal and calibration status instead of blaming the cable', () => {
  mockBle.pairing = { deviceId: null, peripheralId: 'AA:BB', serial: null };
  mockBle.snap = snapshot({
    state: 'connected',
    lastSample: { serial: null, temperature: 29, humidity: 65, ammonia: NaN,
      ammoniaRawAdc: 111, ammoniaDiagnostic: 'CAL REQUIRED' },
  });
  render(<BluetoothScreen />);
  expect(screen.getByText('Live NH3 sensor signal: 111/4095 ADC')).toBeTruthy();
  expect(screen.getByText(/Reference calibration is required/)).toBeTruthy();
  expect(screen.queryByText(/check that the MQ-137 sensor and its cable/)).toBeNull();
});

it.each([
  [12.4, 'LOW', 'Low risk'],
  [20, 'MODERATE', 'Moderate risk'],
  [26, 'HIGH', 'High risk'],
] as const)('shows live NH3 ppm and the firmware category at %s ppm', (ammonia, ammoniaWarning, label) => {
  mockBle.pairing = { deviceId: null, peripheralId: 'AA:BB', serial: null };
  mockBle.snap = snapshot({
    state: 'connected',
    lastSample: { serial: null, temperature: 29, humidity: 65, ammonia, ammoniaWarning },
  });
  render(<BluetoothScreen />);
  expect(screen.getByText(new RegExp(`${ammonia} ppm`))).toBeTruthy();
  expect(screen.getByText(`NH3 (ammonia): ${label}`)).toBeTruthy();
});

it('permission refused: explains and links to settings', () => {
  mockBle.snap = snapshot({ state: 'permission_denied' });
  render(<BluetoothScreen />);
  expect(screen.getByText('Allow Bluetooth permission to connect.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Open settings' })).toBeTruthy();
});

it('permission refused: asks again from the screen', () => {
  mockBle.snap = snapshot({ state: 'permission_denied' });
  render(<BluetoothScreen />);
  fireEvent.press(screen.getByRole('button', { name: 'Allow Bluetooth' }));
  expect(mockBle.startScan).toHaveBeenCalled();
});

it('Bluetooth off: offers to turn it on', () => {
  mockBle.snap = snapshot({ state: 'bluetooth_off' });
  render(<BluetoothScreen />);
  expect(screen.getByText('Turn on Bluetooth to connect.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Turn on Bluetooth' })).toBeTruthy();
});

it('Location off (Android 11 and older): offers to turn it on', () => {
  mockBle.snap = snapshot({ state: 'location_off' });
  render(<BluetoothScreen />);
  expect(screen.getByRole('button', { name: 'Turn on Location' })).toBeTruthy();
});

it('nothing found: tells the farmer what to check on the ESP32', () => {
  render(<BluetoothScreen />);
  fireEvent.press(screen.getByRole('button', { name: 'Scan for sensor' }));
  expect(screen.getByText('No ManokTek node found nearby')).toBeTruthy();
  expect(screen.getByText(/its screen shows the temperature/)).toBeTruthy();
});

it('no Bluetooth (web, Expo Go, unsupported phone): says so without blaming the web', () => {
  mockBle.snap = snapshot({ state: 'unavailable' });
  render(<BluetoothScreen />);
  expect(screen.getByText('Bluetooth is not available in this version of the app or on this device.')).toBeTruthy();
});

it('admin, connected directly: registers the ESP32 from the connected screen', async () => {
  mockBle.snap = snapshot({ state: 'connected' });
  mockBle.pairing = { deviceId: null, peripheralId: 'AA:BB', serial: null };
  mockDevices.data = [{ id: 'd1', device_name: 'node-1', serial_id: null }];
  mockAuth.isAdmin = true;
  mockRegister.mockResolvedValue({ id: 'd9' });
  render(<BluetoothScreen />);
  fireEvent.press(screen.getByRole('button', { name: 'Register this ESP32 and save to the database' }));
  await waitFor(() =>
    expect(mockBle.pairAndConnect).toHaveBeenCalledWith(
      expect.objectContaining({ peripheralId: 'AA:BB' }),
      'd9',
      'MANOKTEK-ESP32-001',
    ),
  );
});

import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { BleRelayControls } from '../BleRelayControls';

jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('../useBle', () => ({
  useBle: () => ({ state: 'connected', pairing: { peripheralId: 'AA' }, lastSampleAt: 1, lastSample: null }),
}));
const mockRead = jest.fn();
const mockWrite = jest.fn();
jest.mock('../session', () => ({
  bleSession: { readRelays: () => mockRead(), setRelay: (command: unknown) => mockWrite(command) },
}));

const initial = { ack: 0, fan: false, bulb: true, fan_manual: false, bulb_manual: false };
function mount() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, networkMode: 'offlineFirst' },
      mutations: { retry: false, gcTime: Infinity, networkMode: 'offlineFirst' },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <BleRelayControls />
    </QueryClientProvider>,
  );
}
afterEach(() => onlineManager.setOnline(true));
beforeEach(() => {
  jest.clearAllMocks();
  mockRead.mockResolvedValue(initial);
});

it('reads and changes Bluetooth outputs with the phone internet offline', async () => {
  onlineManager.setOnline(false);
  const confirmed = { ...initial, ack: 5, fan: true, fan_manual: true };
  mockWrite.mockImplementation(async () => {
    mockRead.mockResolvedValue(confirmed);
    return confirmed;
  });
  mount();
  await waitFor(() =>
    expect(screen.getByRole('switch', { name: 'Fan' }).props.accessibilityState).toMatchObject({ disabled: false }),
  );
  fireEvent.press(screen.getByRole('switch', { name: 'Fan' }));
  await waitFor(() =>
    expect(screen.getByRole('switch', { name: 'Fan' }).props.accessibilityState).toMatchObject({ checked: true }),
  );
  expect(mockWrite).toHaveBeenCalledWith({ fan: true });
});

it('uses confirmed ESP32 states for the design switches', async () => {
  mount();
  await waitFor(() =>
    expect(screen.getByRole('switch', { name: 'Fan' }).props.accessibilityState).toMatchObject({
      checked: false,
      disabled: false,
    }),
  );
  expect(screen.getByRole('switch', { name: 'Bulb' }).props.accessibilityState).toMatchObject({ checked: true });
});

it('does not flip the switch when hardware rejects the command', async () => {
  mockWrite.mockRejectedValue(new Error('Command was not confirmed'));
  mount();
  await waitFor(() =>
    expect(screen.getByRole('switch', { name: 'Fan' }).props.accessibilityState).toMatchObject({ disabled: false }),
  );
  fireEvent.press(screen.getByRole('switch', { name: 'Fan' }));
  await waitFor(() => expect(screen.getByText('Command was not confirmed')).toBeTruthy());
  expect(screen.getByRole('switch', { name: 'Fan' }).props.accessibilityState).toMatchObject({ checked: false });
  expect(mockWrite).toHaveBeenCalledWith({ fan: true });
});

it('leaves unknown states disabled until the ESP32 responds', () => {
  mockRead.mockReturnValue(new Promise(() => undefined));
  mount();
  expect(screen.getByRole('switch', { name: 'Fan' }).props.accessibilityState).toMatchObject({ disabled: true });
  expect(screen.getByRole('switch', { name: 'Bulb' }).props.accessibilityState).toMatchObject({ disabled: true });
});

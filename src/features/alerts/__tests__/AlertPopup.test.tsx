import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { AppState } from 'react-native';

import type { AlertWithNode, NodeStatus } from '@/data/types';
import { usePreferences } from '@/store/preferences';

import { AlertPopupHost } from '../AlertPopup';
import { useLocalAlertStore } from '../local-alerts';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- jest.mock factories cannot use imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
const mockNotify = jest.fn(async (_n: { title: string; body: string; level: string; alertId: number }) => undefined);
jest.mock('@/features/notifications/push', () => ({ notifyLocally: (n: never) => mockNotify(n) }));

jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- native safe area test fixture
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('expo-haptics', () => ({
  notificationAsync: jest.fn(async () => undefined),
  NotificationFeedbackType: { Warning: 'warning' },
}));
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...a: unknown[]) => mockPush(...a) } }));
jest.mock('@/data', () => ({
  api: { getAlertSettings: jest.fn(async () => ({ notification_interval_minutes: 15 })) },
  ApiError: class ApiError extends Error {},
}));
jest.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { notify_moderate: true, notify_device: true }, session: { userId: 'u1' } }),
}));

const mockData = {
  alerts: [] as AlertWithNode[],
  nodes: [] as NodeStatus[],
};
jest.mock('../NotificationsSheet', () => ({ useRecentAlerts: () => ({ data: mockData.alerts }) }));
jest.mock('@/features/dashboard/hooks', () => ({
  useNodeStatuses: () => ({ data: mockData.nodes }),
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- jest.mock factories cannot use imports
  useThresholds: () => ({ data: require('@/shared/risk').DEFAULT_THRESHOLDS }),
}));
const mockBle = {
  pairing: null as null | { deviceId: string | null; peripheralId: string },
  state: 'idle',
  lastSample: null as null | { temperature: number; humidity: number; ammonia: number; serial: null },
  lastSampleAt: null as number | null,
};
jest.mock('@/features/ble/useBle', () => ({ useBle: () => mockBle }));
const mockAck = jest.fn(async (_id: number) => undefined);
jest.mock('../hooks', () => ({
  useAcknowledge: () => ({ mutateAsync: (id: number) => mockAck(id) }),
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- jest.mock factories cannot use imports
  useLocalAlerts: () => require('../local-alerts').useLocalAlertStore((s: { alerts: unknown[] }) => s.alerts),
}));

const fresh = () => new Date(Date.now() - 60_000).toISOString();

function node(over: Partial<NodeStatus> = {}): NodeStatus {
  return {
    device_id: 'dev-1',
    device_name: 'node-1',
    house_id: 'house-1',
    house_name: 'Bahay 1',
    node_location: 'rear',
    status: 'online',
    last_seen: fresh(),
    assigned_user_id: 'u1',
    temperature: 30,
    humidity: 60,
    dht_recorded_at: fresh(),
    ammonia_ppm: 3,
    ammonia_below_detection: false,
    ammonia_recorded_at: fresh(),
    dht_latest_status: 'valid',
    ammonia_latest_status: 'valid',
    last_event_type: null,
    last_event_at: null,
    ...over,
  };
}

function alert(id: number, over: Partial<AlertWithNode> = {}): AlertWithNode {
  return {
    id,
    device_id: 'dev-1',
    user_id: 'u1',
    dht_reading_id: 1,
    ammonia_reading_id: null,
    parameter: 'temperature',
    risk_level: 'high',
    alert_type: 'health',
    is_critical: false,
    observed_value: 36.2,
    message: 'HIGH — Too hot in Rear section (36.2 °C).',
    status: 'unread',
    device_ref: null,
    pushed_at: null,
    acknowledged_at: null,
    acknowledged_by: null,
    created_at: fresh(),
    updated_at: fresh(),
    node_location: 'rear',
    device_name: 'node-1',
    house_name: 'Bahay 1',
    ...over,
  };
}

let client: QueryClient;
const wrap = (ui: ReactElement) => <QueryClientProvider client={client}>{ui}</QueryClientProvider>;

/** Mount with a quiet start, then deliver new data the way a refetch would. */
function start() {
  const view = render(wrap(<AlertPopupHost />));
  return {
    deliver(next: Partial<typeof mockData>) {
      Object.assign(mockData, next);
      view.rerender(wrap(<AlertPopupHost />));
    },
  };
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['admin', 'settings'], { notification_interval_minutes: 15 });
  mockData.alerts = [];
  mockData.nodes = [node()];
  Object.assign(mockBle, { pairing: null, state: 'idle', lastSample: null, lastSampleAt: null });
  usePreferences.setState({ vibrate: false, muteAlarm: false });
  useLocalAlertStore.setState({ alerts: [], lastId: 0 });
  jest.clearAllMocks();
});

afterEach(() => client.clear());

it('normal readings: no pop-up', () => {
  start();
  expect(screen.queryByTestId('risk-alert-dialog')).toBeNull();
});

it('a new High alert pops up with the reading, the limit, the status now and what to do', () => {
  const app = start();
  app.deliver({ alerts: [alert(1)], nodes: [node({ temperature: 33 })] });

  expect(screen.getByText('URGENT — act now')).toBeTruthy();
  expect(screen.getByText('Alert: High Risk Detected!')).toBeTruthy();
  expect(screen.getByText('Too hot')).toBeTruthy();
  expect(screen.getByText('Rear section · Bahay 1')).toBeTruthy();
  expect(screen.getByLabelText('Reading: 36.2 °C')).toBeTruthy();
  expect(screen.getByLabelText('Limit: Above 35 °C is High risk')).toBeTruthy();
  expect(screen.getByLabelText('Safe range: 28–32 °C')).toBeTruthy();
  expect(screen.getByLabelText('Now: Moderate risk (33 °C)')).toBeTruthy();
  expect(screen.getByText(/Cool the house now/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'See details' })).toBeTruthy();
});

it('"I Understand" acknowledges the alert and closes the pop-up', async () => {
  const app = start();
  app.deliver({ alerts: [alert(7)] });
  await act(async () => fireEvent.press(screen.getByRole('button', { name: 'I Understand' })));
  expect(mockAck).toHaveBeenCalledWith(7);
  expect(screen.queryByTestId('risk-alert-dialog')).toBeNull();
});

it('"Remind me later" closes without acknowledging, and the same alert does not pop up again', () => {
  const app = start();
  app.deliver({ alerts: [alert(8)] });
  fireEvent.press(screen.getByRole('button', { name: 'Remind me later' }));
  expect(mockAck).not.toHaveBeenCalled();
  expect(screen.queryByTestId('risk-alert-dialog')).toBeNull();
  app.deliver({ alerts: [alert(8)] });
  expect(screen.queryByTestId('risk-alert-dialog')).toBeNull();
});

it('"See details" opens the alert without acknowledging it', () => {
  const app = start();
  app.deliver({ alerts: [alert(9)] });
  fireEvent.press(screen.getByRole('button', { name: 'See details' }));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/alert/[id]', params: { id: '9' } });
  expect(mockAck).not.toHaveBeenCalled();
});

it('a High alert is shown in front of a Moderate one, which follows after', async () => {
  const app = start();
  app.deliver({ alerts: [alert(10, { parameter: 'humidity', risk_level: 'moderate', observed_value: 75 })] });
  expect(screen.getByText('Alert: Moderate Risk Detected!')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();

  app.deliver({ alerts: [alert(11, { device_id: 'dev-2', node_location: 'front' }), ...mockData.alerts] });
  expect(screen.getByText('Alert: High Risk Detected!')).toBeTruthy();
  expect(screen.getByText('1 more alert is waiting')).toBeTruthy();

  await act(async () => fireEvent.press(screen.getByRole('button', { name: 'I Understand' })));
  expect(mockAck).toHaveBeenCalledWith(11);
  expect(screen.getByText('Alert: Moderate Risk Detected!')).toBeTruthy();
});

it('Mute Alarm does not hide the pop-up', () => {
  usePreferences.setState({ muteAlarm: true });
  const app = start();
  app.deliver({ alerts: [alert(12)] });
  expect(screen.getByTestId('risk-alert-dialog')).toBeTruthy();
});

it('without internet, a live High reading still pops up (not saved yet, so no details)', () => {
  const app = start();
  app.deliver({ nodes: [node({ temperature: 36.4 })] });
  expect(screen.getByText('Alert: High Risk Detected!')).toBeTruthy();
  expect(screen.getByText(/saved in Alerts once the phone is online/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'See details' })).toBeNull();
});

it('the saved alert for a condition already shown does not pop up twice', async () => {
  const app = start();
  app.deliver({ nodes: [node({ temperature: 36.4 })] });
  app.deliver({ alerts: [alert(13)] });
  expect(screen.getAllByTestId('risk-alert-dialog')).toHaveLength(1);
  // …but "I Understand" acknowledges it.
  await act(async () => fireEvent.press(screen.getByRole('button', { name: 'I Understand' })));
  expect(mockAck).toHaveBeenCalledWith(13);
  expect(screen.queryByTestId('risk-alert-dialog')).toBeNull();
});

it('tells the user when the reading is back to normal', async () => {
  const app = start();
  app.deliver({ nodes: [node({ temperature: 36.4 })] });
  await act(async () => fireEvent.press(screen.getByRole('button', { name: 'I Understand' })));
  app.deliver({ nodes: [node({ temperature: 30 })] });
  expect(screen.getByText('Temperature is back to normal — Rear section · Bahay 1')).toBeTruthy();
});

it('a sensor problem shows the server message (no made-up advice)', () => {
  const app = start();
  app.deliver({
    alerts: [
      alert(14, {
        alert_type: 'device',
        parameter: null,
        risk_level: 'moderate',
        observed_value: null,
        message: 'Sensor node-1 stopped sending data.',
      }),
    ],
  });
  expect(screen.getByText('Sensor node-1 stopped sending data.')).toBeTruthy();
  expect(screen.queryByText('What to do')).toBeNull();
});

it('a sensor connected directly over Bluetooth pops up after 3 High samples in a row', () => {
  mockData.nodes = [];
  Object.assign(mockBle, { pairing: { deviceId: null, peripheralId: 'AA:BB' }, state: 'connected' });
  const app = start();
  const sample = (temperature: number, i: number) => {
    mockBle.lastSample = { temperature, humidity: 60, ammonia: 3, serial: null };
    mockBle.lastSampleAt = Date.now() + i;
    app.deliver({});
  };
  sample(36.5, 1);
  sample(36.5, 2);
  expect(screen.queryByTestId('risk-alert-dialog')).toBeNull();
  sample(36.5, 3);
  expect(screen.getByText('Alert: High Risk Detected!')).toBeTruthy();
  expect(screen.getByText('Bluetooth sensor')).toBeTruthy();
  expect(screen.getByLabelText('Now: High risk (36.5 °C)')).toBeTruthy();
});

describe('a sensor connected directly over Bluetooth (no server alerts)', () => {
  const connectDirect = () => {
    mockData.nodes = [];
    Object.assign(mockBle, { pairing: { deviceId: null, peripheralId: 'AA:BB' }, state: 'connected' });
    const app = start();
    let i = 0;
    return (temperature: number, times = 3) => {
      for (let n = 0; n < times; n++) {
        mockBle.lastSample = { temperature, humidity: 60, ammonia: 3, serial: null };
        mockBle.lastSampleAt = Date.now() + ++i;
        app.deliver({});
      }
    };
  };

  it('saves the pop-up in Alerts, and "I Understand" acknowledges it', async () => {
    const sample = connectDirect();
    sample(36.5);
    const saved = useLocalAlertStore.getState().alerts;
    expect(saved).toEqual([
      expect.objectContaining({
        device_id: 'direct:AA:BB',
        user_id: 'u1',
        parameter: 'temperature',
        risk_level: 'high',
        observed_value: 36.5,
        status: 'unread',
        house_name: 'Bluetooth sensor',
        message: 'High risk — Too hot (36.5 °C)',
      }),
    ]);
    expect(saved[0].id).toBeLessThan(0);
    // Saved, so the pop-up offers the details and no longer says it is waiting for internet.
    expect(screen.getByRole('button', { name: 'See details' })).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByRole('button', { name: 'I Understand' })));
    expect(mockAck).toHaveBeenCalledWith(saved[0].id);
  });

  it('saves one alert per condition and level: more samples at that level add none, getting worse adds one', () => {
    const sample = connectDirect();
    sample(34); // Moderate
    expect(useLocalAlertStore.getState().alerts).toHaveLength(1);
    fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    sample(34);
    expect(useLocalAlertStore.getState().alerts).toHaveLength(1);
    sample(36.5); // High
    expect(useLocalAlertStore.getState().alerts.map((a) => a.risk_level)).toEqual(['high', 'moderate']);
  });

  it('shows a phone notification only while the app is in the background', () => {
    const state = AppState.currentState;
    try {
      AppState.currentState = 'active';
      const sample = connectDirect();
      sample(36.5);
      expect(mockNotify).not.toHaveBeenCalled();
      sample(30); // back to normal
      AppState.currentState = 'background';
      sample(36.5);
      expect(mockNotify).toHaveBeenCalledWith(
        expect.objectContaining({
          level: 'high',
          title: 'Alert: High Risk Detected!',
          body: 'High risk — Too hot (36.5 °C)',
        }),
      );
    } finally {
      AppState.currentState = state;
    }
  });
});

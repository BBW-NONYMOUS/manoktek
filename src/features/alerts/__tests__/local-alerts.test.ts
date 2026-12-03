import type { AlertWithNode } from '@/data/types';

import { getLocalAlert, localAlertsFor, mergeAlerts, useLocalAlertStore } from '../local-alerts';
import type { RiskEvent } from '../risk-events';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- jest.mock factories cannot use imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const NOW = Date.parse('2026-10-20T08:00:00Z');

const event = (over: Partial<RiskEvent> = {}): RiskEvent => ({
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
  detectedAt: new Date(NOW).toISOString(),
  ...over,
});

beforeEach(() => useLocalAlertStore.setState({ alerts: [], lastId: 0 }));

it('saves alerts with negative ids, newest first, per user', () => {
  const add = useLocalAlertStore.getState().add;
  const a = add(event(), 'u1', 'High risk — Too hot (36.5 °C)', NOW);
  const b = add(event({ detectedAt: new Date(NOW + 60_000).toISOString() }), 'u1', 'second', NOW + 60_000);
  add(event(), 'u2', 'other user', NOW);
  expect([a, b]).toEqual([-1, -2]);
  expect(localAlertsFor('u1').map((x) => x.id)).toEqual([-2, -1]);
  expect(localAlertsFor(null)).toEqual([]);
  expect(getLocalAlert(a, 'u2')).toBeNull();
  expect(getLocalAlert(a, 'u1')).toEqual(
    expect.objectContaining({ status: 'unread', risk_level: 'high', message: 'High risk — Too hot (36.5 °C)' }),
  );
});

it('acknowledges once and keeps who and when', () => {
  const id = useLocalAlertStore.getState().add(event(), 'u1', 'x', NOW);
  useLocalAlertStore.getState().acknowledge(id, 'u1', NOW + 1000);
  useLocalAlertStore.getState().acknowledge(id, 'u2', NOW + 2000);
  expect(getLocalAlert(id, 'u1')).toEqual(
    expect.objectContaining({
      status: 'acknowledged',
      acknowledged_by: 'u1',
      acknowledged_at: new Date(NOW + 1000).toISOString(),
    }),
  );
});

it('forgets alerts older than 90 days', () => {
  const add = useLocalAlertStore.getState().add;
  add(event({ detectedAt: new Date(NOW - 91 * 24 * 60 * 60_000).toISOString() }), 'u1', 'old', NOW);
  add(event(), 'u1', 'new', NOW);
  expect(localAlertsFor('u1').map((a) => a.message)).toEqual(['new']);
});

it('merges server and phone alerts by time, newest first', () => {
  const at = (id: number, created_at: string) => ({ id, created_at }) as AlertWithNode;
  const server = [at(5, '2026-10-20T08:00:00Z'), at(4, '2026-10-20T06:00:00Z')];
  const local = [at(-1, '2026-10-20T07:00:00Z')];
  expect(mergeAlerts(server, local).map((a) => a.id)).toEqual([5, -1, 4]);
  expect(mergeAlerts(server, [])).toEqual(server);
});

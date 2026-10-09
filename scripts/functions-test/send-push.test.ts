import { call, fakeClient, loadFunction, post, type Handler, type Query, type Result } from './harness';

const SECRET = 'webhook-secret';

const mockState = {
  service: fakeClient(() => undefined),
  answer: (_q: Query): Result | undefined => undefined,
};

jest.mock('../../supabase/functions/_shared/clients.ts', () => ({
  serviceClient: () => mockState.service.client,
  userClient: () => {
    throw new Error('send-push must not act as a user');
  },
}));

const alert = (over: Record<string, unknown> = {}) => ({
  id: 5,
  device_id: 'dev-1',
  user_id: 'op-1',
  parameter: 'ammonia',
  risk_level: 'high',
  alert_type: 'health',
  is_critical: false,
  message: 'Ammonia is high',
  pushed_at: null,
  created_at: '2026-10-08T06:00:00Z',
  ...over,
});

const people = [
  { id: 'op-1', role: 'operator', is_active: true, notify_moderate: true, notify_device: true },
  { id: 'admin-1', role: 'admin', is_active: true, notify_moderate: false, notify_device: false },
];

let handler: Handler;
const fetchMock = jest.fn();
beforeAll(() => {
  handler = loadFunction('../../supabase/functions/send-push/index.ts', { PUSH_WEBHOOK_SECRET: SECRET });
  global.fetch = fetchMock as unknown as typeof fetch;
});

let recent: { risk_level: string; is_critical: boolean }[];
let tokens: { expo_push_token: string; muted?: boolean }[];
let settings: Record<string, unknown>;
beforeEach(() => {
  recent = [];
  tokens = [{ expo_push_token: 'tok-op' }, { expo_push_token: 'dead-token' }];
  settings = { push_moderate: true, notification_interval_minutes: 15 };
  fetchMock.mockReset().mockImplementation(async (_url: string, init: { body: string }) => ({
    json: async () => ({
      data: (JSON.parse(init.body) as { to: string }[]).map((m) =>
        m.to === 'dead-token' ? { status: 'error', details: { error: 'DeviceNotRegistered' } } : { status: 'ok' },
      ),
    }),
  }));
  mockState.answer = () => undefined;
  mockState.service = fakeClient((q) => {
    if (q.table === 'alert_settings') return { data: settings };
    if (q.table === 'alerts' && q.op === 'select') return { data: recent };
    if (q.table === 'devices') return { data: { node_location: 'rear', device_name: 'node-1' } };
    if (q.table === 'profiles') return { data: people };
    if (q.table === 'push_tokens' && q.op === 'select') return { data: tokens };
    return mockState.answer(q);
  });
});

const hook = (record: Record<string, unknown>, secret = SECRET) =>
  call(handler, post({ type: 'INSERT', table: 'alerts', record }, { 'x-webhook-secret': secret }));
const pushedMessages = () =>
  fetchMock.mock.calls.flatMap(([, init]) => JSON.parse((init as { body: string }).body) as Record<string, unknown>[]);

describe('send-push', () => {
  it('only the database webhook (with the secret) may call it', async () => {
    expect((await hook(alert(), 'wrong')).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('pushes a High alert to everyone, marks it pushed, and removes dead tokens', async () => {
    const res = await hook(alert());
    expect(res.body).toEqual({ ok: true, sent: 1 });
    const [msg] = pushedMessages();
    expect(msg).toMatchObject({
      channelId: 'critical',
      sound: 'default',
      title: '⚠ HIGH — Ammonia · Rear section',
      data: { alertId: 5 },
    });
    expect(mockState.service.queries.find((q) => q.table === 'alerts' && q.op === 'update')!.values).toHaveProperty(
      'pushed_at',
    );
    expect(mockState.service.queries.some((q) => q.table === 'push_tokens' && q.op === 'delete')).toBe(true);
  });

  it('a phone with Mute Alarm on gets the silent channel and no sound', async () => {
    tokens = [{ expo_push_token: 'tok-muted', muted: true }];
    await hook(alert());
    await hook(alert({ id: 6, risk_level: 'moderate' }));
    const [high, moderate] = pushedMessages();
    expect(high).toMatchObject({ to: 'tok-muted', channelId: 'critical-silent' });
    expect(high.sound).toBeUndefined();
    expect(moderate).toMatchObject({ to: 'tok-muted', channelId: 'warnings-silent' });
  });

  it('skips Low risk, non-inserts and already-pushed alerts', async () => {
    expect((await hook(alert({ risk_level: 'low' }))).body).toEqual({ skipped: 'low risk' });
    expect((await hook(alert({ pushed_at: '2026-10-08T06:01:00Z' }))).body).toEqual({ skipped: 'already pushed' });
    const update = await call(
      handler,
      post({ type: 'UPDATE', table: 'alerts', record: alert() }, { 'x-webhook-secret': SECRET }),
    );
    expect(update.body).toEqual({ skipped: 'not an alert insert' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('respects the admin "push moderate" switch', async () => {
    settings.push_moderate = false;
    expect((await hook(alert({ risk_level: 'moderate' }))).body).toEqual({ skipped: 'moderate pushes disabled' });
  });

  it('cooldown: the same problem pushed recently is not pushed again…', async () => {
    recent = [{ risk_level: 'high', is_critical: false }];
    expect((await hook(alert())).body).toEqual({ skipped: 'cooldown' });
  });

  it('…unless it got worse (escalation always notifies)', async () => {
    recent = [{ risk_level: 'moderate', is_critical: false }];
    expect((await hook(alert())).body).toMatchObject({ ok: true });
    recent = [{ risk_level: 'high', is_critical: false }];
    expect((await hook(alert({ is_critical: true }))).body).toMatchObject({ ok: true });
  });

  it('Moderate warnings follow each person’s preference', async () => {
    await hook(alert({ risk_level: 'moderate' }));
    const tokenQuery = mockState.service.queries.find((q) => q.table === 'push_tokens' && q.op === 'select')!;
    const recipients = tokenQuery.calls.find(([m]) => m === 'in')![1][1];
    expect(recipients).toEqual(['op-1']); // the admin turned moderate warnings off
  });

  it('no recipients → nothing sent', async () => {
    mockState.service = fakeClient((q) => {
      if (q.table === 'alert_settings') return { data: settings };
      if (q.table === 'alerts' && q.op === 'select') return { data: [] };
      if (q.table === 'profiles') return { data: [] };
      return { data: null };
    });
    expect((await hook(alert())).body).toEqual({ skipped: 'no recipients' });
  });
});

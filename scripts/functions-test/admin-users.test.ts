import { call, fakeClient, hasEq, loadFunction, post, type Handler, type Query, type Result } from './harness';

const ADMIN = 'admin-1';
const OTHER = 'user-2';

const mockState = {
  service: fakeClient(() => undefined),
  caller: { id: ADMIN, role: 'admin', is_active: true } as { id: string; role: string; is_active: boolean } | null,
  answer: (_q: Query): Result | undefined => undefined,
};

jest.mock('../../supabase/functions/_shared/clients.ts', () => ({
  serviceClient: () => mockState.service.client,
  userClient: () => ({
    auth: {
      getUser: async () =>
        mockState.caller ? { data: { user: { id: mockState.caller.id } }, error: null } : { data: { user: null }, error: { message: 'bad jwt' } },
    },
  }),
}));

let handler: Handler;
beforeAll(() => {
  handler = loadFunction('../../supabase/functions/admin-users/index.ts');
});

beforeEach(() => {
  mockState.caller = { id: ADMIN, role: 'admin', is_active: true };
  mockState.answer = () => undefined;
  mockState.service = fakeClient((q) => {
    // The caller's own profile (admin check)
    if (q.table === 'profiles' && q.op === 'select' && hasEq(q, 'id', mockState.caller?.id) && q.calls.some(([m, a]) => m === 'select' && a[0] === 'role, is_active')) {
      return { data: mockState.caller };
    }
    return mockState.answer(q);
  });
});

const auth = { Authorization: 'Bearer token' };
const send = (body: unknown, headers: Record<string, string> = auth) => call(handler, post(body, headers));
const profileUpdates = () => mockState.service.queries.filter((q) => q.table === 'profiles' && q.op === 'update');

describe('admin-users: who may call it', () => {
  it('requires a signed-in user', async () => {
    expect((await send({ action: 'update', user_id: OTHER }, {})).status).toBe(401);
    mockState.caller = null;
    expect((await send({ action: 'update', user_id: OTHER })).status).toBe(401);
  });

  it('requires an ACTIVE admin', async () => {
    mockState.caller = { id: 'op-1', role: 'operator', is_active: true };
    expect((await send({ action: 'update', user_id: OTHER, full_name: 'x' })).status).toBe(403);
    mockState.caller = { id: ADMIN, role: 'admin', is_active: false };
    expect((await send({ action: 'update', user_id: OTHER, full_name: 'x' })).status).toBe(403);
  });

  it('answers CORS preflight and refuses other methods', async () => {
    expect((await handler(new Request('http://localhost/fn', { method: 'OPTIONS' }))).status).toBe(200);
    expect((await handler(new Request('http://localhost/fn', { method: 'GET' }))).status).toBe(405);
  });

  it('rejects a body that is not JSON', async () => {
    const res = await handler(new Request('http://localhost/fn', { method: 'POST', headers: auth, body: 'not json' }));
    expect(res.status).toBe(400);
  });
});

describe('admin-users: update', () => {
  it('an empty update is a clear 400, not a database error', async () => {
    const res = await send({ action: 'update', user_id: OTHER });
    expect(res).toEqual({ status: 400, body: { error: 'Nothing to update' } });
    expect(profileUpdates()).toHaveLength(0);
  });

  it('changes the role in the profile AND the login token', async () => {
    mockState.answer = (q) => (q.table === 'profiles' && q.op === 'update' ? { data: { id: OTHER, role: 'admin' } } : undefined);
    const res = await send({ action: 'update', user_id: OTHER, role: 'admin' });
    expect(res.status).toBe(200);
    expect(profileUpdates()[0].values).toEqual({ role: 'admin' });
    expect(mockState.service.authAdmin.updateUserById).toHaveBeenCalledWith(OTHER, { app_metadata: { role: 'admin' } });
  });

  it('a taken username leaves the role in the login token untouched (no half-applied change)', async () => {
    mockState.answer = (q) =>
      q.table === 'profiles' && q.op === 'update' ? { error: { message: 'duplicate key', code: '23505' } } : undefined;
    const res = await send({ action: 'update', user_id: OTHER, username: 'taken', role: 'admin' });
    expect(res).toEqual({ status: 400, body: { error: 'That username is already taken' } });
    expect(mockState.service.authAdmin.updateUserById).not.toHaveBeenCalled();
  });

  it('reports a failed login-token update instead of ignoring it', async () => {
    mockState.answer = (q) => (q.table === 'profiles' && q.op === 'update' ? { data: { id: OTHER, role: 'admin' } } : undefined);
    mockState.service.authAdmin.updateUserById.mockResolvedValueOnce({ data: {}, error: { message: 'auth down' } });
    const res = await send({ action: 'update', user_id: OTHER, role: 'admin' });
    expect(res.status).toBe(500);
    expect(res.body.error).toMatch(/login token.*auth down/);
  });

  it('an admin cannot remove their own admin role', async () => {
    const res = await send({ action: 'update', user_id: ADMIN, role: 'operator' });
    expect(res.status).toBe(400);
    expect(profileUpdates()).toHaveLength(0);
  });

  it('validates username, phone and role', async () => {
    expect((await send({ action: 'update', user_id: OTHER, username: 'a b' })).status).toBe(400);
    expect((await send({ action: 'update', user_id: OTHER, contact_number: '12345' })).status).toBe(400);
    expect((await send({ action: 'update', user_id: OTHER, role: 'owner' })).status).toBe(400);
  });
});

describe('admin-users: create', () => {
  const valid = { action: 'create', email: ' Ana@Farm.PH ', password: 'longenough', username: 'ana_1', role: 'operator' };

  it('creates a confirmed user with the role in app_metadata (users cannot set it themselves)', async () => {
    mockState.answer = (q) => (q.table === 'profiles' && hasEq(q, 'id', 'new-user') ? { data: { id: 'new-user' } } : undefined);
    const res = await send(valid);
    expect(res.status).toBe(201);
    expect(mockState.service.authAdmin.createUser).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'ana@farm.ph', email_confirm: true, app_metadata: { role: 'operator' } }),
    );
  });

  it('refuses a taken username before creating anything', async () => {
    mockState.answer = (q) => (q.table === 'profiles' && hasEq(q, 'username', 'ana_1') ? { data: { id: 'someone' } } : undefined);
    expect((await send(valid)).status).toBe(409);
    expect(mockState.service.authAdmin.createUser).not.toHaveBeenCalled();
  });

  it('validates the input', async () => {
    expect((await send({ ...valid, email: 'nope' })).status).toBe(400);
    expect((await send({ ...valid, password: 'short' })).status).toBe(400);
    expect((await send({ ...valid, role: 'root' })).status).toBe(400);
    expect((await send({ ...valid, contact_number: '0812' })).status).toBe(400);
  });
});

describe('admin-users: set_active / reset_password', () => {
  it('an admin cannot deactivate themselves', async () => {
    expect((await send({ action: 'set_active', user_id: ADMIN, is_active: false })).status).toBe(400);
  });

  it('deactivating bans the login and removes push tokens', async () => {
    mockState.answer = (q) => (q.table === 'profiles' && q.op === 'update' ? { data: { id: OTHER, is_active: false } } : undefined);
    const res = await send({ action: 'set_active', user_id: OTHER, is_active: false });
    expect(res.status).toBe(200);
    expect(mockState.service.authAdmin.updateUserById).toHaveBeenCalledWith(OTHER, { ban_duration: '876000h' });
    expect(mockState.service.queries.some((q) => q.table === 'push_tokens' && q.op === 'delete' && hasEq(q, 'user_id', OTHER))).toBe(true);
  });

  it('reactivating lifts the ban', async () => {
    mockState.answer = (q) => (q.table === 'profiles' && q.op === 'update' ? { data: { id: OTHER, is_active: true } } : undefined);
    await send({ action: 'set_active', user_id: OTHER, is_active: true });
    expect(mockState.service.authAdmin.updateUserById).toHaveBeenCalledWith(OTHER, { ban_duration: 'none' });
  });

  it('password reset needs 8+ characters', async () => {
    expect((await send({ action: 'reset_password', user_id: OTHER, password: 'short' })).status).toBe(400);
    expect((await send({ action: 'reset_password', user_id: OTHER, password: 'longenough' })).status).toBe(200);
  });

  it('unknown actions are refused', async () => {
    expect((await send({ action: 'drop_all' })).status).toBe(400);
  });
});

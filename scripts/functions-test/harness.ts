/**
 * Runs a Supabase Edge Function's real handler under Jest: a stand-in for
 * `Deno.serve` captures the handler, and a fake Supabase client records every
 * query and answers it from a test-provided function.
 */
export type Handler = (req: Request) => Promise<Response>;

export interface Query {
  table: string;
  /** select | insert | update | delete | upsert | rpc */
  op: string;
  /** Every builder call, e.g. ['eq', ['id', 'x']] */
  calls: [string, unknown[]][];
  /** First argument of insert/update/upsert/rpc */
  values: unknown;
}

export interface Result {
  data?: unknown;
  error?: { message: string; code?: string } | null;
}

const WRITES = ['insert', 'update', 'delete', 'upsert'];

/** A chainable, awaitable stand-in for supabase-js's query builder. */
export function fakeClient(answer: (q: Query) => Result | undefined) {
  const queries: Query[] = [];
  const builder = (q: Query): unknown => {
    const b: unknown = new Proxy(
      {},
      {
        get(_t, prop: string) {
          if (prop === 'then') {
            return (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) =>
              Promise.resolve({ data: null, error: null, ...answer(q) }).then(ok, fail);
          }
          return (...args: unknown[]) => {
            q.calls.push([prop, args]);
            if (WRITES.includes(prop) && q.op === 'select') {
              q.op = prop;
              q.values = args[0];
            }
            return b;
          };
        },
      },
    );
    return b;
  };
  const authAdmin = {
    createUser: jest.fn(async () => ({ data: { user: { id: 'new-user' } }, error: null })),
    updateUserById: jest.fn(async () => ({ data: {}, error: null as { message: string } | null })),
  };
  return {
    queries,
    authAdmin,
    client: {
      from(table: string) {
        const q: Query = { table, op: 'select', calls: [], values: undefined };
        queries.push(q);
        return builder(q);
      },
      rpc(fn: string, args: unknown) {
        const q: Query = { table: fn, op: 'rpc', calls: [], values: args };
        queries.push(q);
        return builder(q);
      },
      auth: { admin: authAdmin, getUser: jest.fn() },
    },
  };
}

/** Does this query filter `column = value`? */
export const hasEq = (q: Query, column: string, value?: unknown) =>
  q.calls.some(([m, a]) => m === 'eq' && a[0] === column && (value === undefined || a[1] === value));

/** Load an Edge Function module with a fake Deno runtime and return its handler. */
export function loadFunction(path: string, env: Record<string, string> = {}): Handler {
  let handler: Handler | null = null;
  (globalThis as unknown as { Deno: unknown }).Deno = {
    env: { get: (k: string) => env[k] },
    serve: (h: Handler) => {
      handler = h;
    },
  };
  jest.isolateModules(() => {
    require(path);
  });
  if (!handler) throw new Error(`${path} did not call Deno.serve`);
  return handler;
}

export function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request('http://localhost/fn', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

export async function call(handler: Handler, req: Request): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await handler(req);
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

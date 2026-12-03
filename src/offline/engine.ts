import { getMeta, setMeta, wipe, type LocalDb } from './db';
import { commandMaxAgeMs, reapplyPending, removePlaceholder, versionOf } from './ops';
import {
  countOutbox,
  getOutboxRow,
  listOutbox,
  removeOutboxRow,
  resetBackoff,
  retryWithBase,
  type OutboxRow,
} from './outbox';
import { pull, type FetchPage } from './pull';
import { push, type SendFn } from './push';
import { useSyncStatus } from './status';

export interface EngineDeps {
  openDb: () => Promise<LocalDb>;
  fetchPage: FetchPage;
  send: SendFn;
  isOnline: () => boolean;
  now?: () => number;
}

/** What happened to a change the user just made while online. */
export type PushOutcome =
  | { status: 'sent'; value: unknown }
  | { status: 'pending' }
  | { status: 'failed'; error: string; code: string | null }
  | { status: 'conflict'; server: unknown };

type Listener = (tables: Set<string>) => void;

/**
 * Runs the sync for the signed-in user: send waiting changes, download what
 * changed, then put back changes still waiting. Only one run at a time; a
 * request during a run schedules exactly one more.
 */
export class SyncEngine {
  private userId: string | null = null;
  private starting: { userId: string; done: Promise<void> } | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private queuedSync: Promise<void> | null = null;
  private firstSync: Promise<void> | null = null;
  private listeners = new Set<Listener>();

  constructor(private readonly deps: EngineDeps) {}

  private now() {
    return this.deps.now?.() ?? Date.now();
  }

  get currentUser() {
    return this.userId;
  }

  db() {
    return this.deps.openDb();
  }

  /** Signed in: use this user's local data (another account's is erased first). */
  start(userId: string): Promise<void> {
    if (this.starting?.userId === userId) return this.starting.done;
    const done = this.doStart(userId).catch((e) => {
      // Let the next start() try again (e.g. the database could not be opened).
      if (this.starting?.done === done) this.starting = null;
      throw e;
    });
    this.starting = { userId, done };
    return done;
  }

  private async doStart(userId: string): Promise<void> {
    const db = await this.deps.openDb();
    const owner = await getMeta(db, 'owner');
    if (owner && owner !== userId) await wipe(db);
    await setMeta(db, 'owner', userId);
    this.userId = userId;
    const lastPull = await getMeta(db, 'last_pull_at');
    useSyncStatus.setState({ lastSyncAt: lastPull });
    await this.refreshStatus();
    const first = this.sync();
    // Screens wait only for the very first download; afterwards they show local data at once.
    this.firstSync = lastPull ? Promise.resolve() : first;
  }

  /** Signed out: forget everything stored for this user. */
  async stop(): Promise<void> {
    this.userId = null;
    this.starting = null;
    this.firstSync = null;
    await this.exclusive(async () => {
      await wipe(await this.deps.openDb());
    });
    useSyncStatus.setState({ pending: 0, issues: 0, lastSyncAt: null, syncing: false });
  }

  /** Resolves once the first download after sign-in has finished (or failed). */
  async whenReady(): Promise<void> {
    await this.starting?.done.catch(() => undefined);
    await this.firstSync;
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Send + download now (coalesced). Never throws. */
  sync(): Promise<void> {
    if (this.queuedSync) return this.queuedSync;
    const run = this.exclusive(async () => {
      this.queuedSync = null;
      await this.runSync();
    });
    this.queuedSync = run;
    return run;
  }

  /** Upload waiting changes without downloading the server snapshots. */
  async upload(): Promise<void> {
    // Live samples arrive every ten seconds. Upload the durable outbox without
    // downloading all dashboard/history tables on every sensor notification.
    await this.exclusive(async () => {
      try {
        await this.pushPhase(await this.deps.openDb());
      } finally {
        await this.refreshStatus();
      }
    });
  }

  /** Back online: retry waiting changes right away. */
  async wake(): Promise<void> {
    if (!this.userId) return;
    await resetBackoff(await this.deps.openDb());
    await this.sync();
  }

  /** Send a just-queued change immediately and report what happened to it. */
  async pushNow(clientId: string): Promise<PushOutcome> {
    const db = await this.deps.openDb();
    const sent = await this.exclusive(async () => {
      await resetBackoff(db);
      return this.pushPhase(db);
    });
    const row = await getOutboxRow(db, clientId);
    await this.refreshStatus();
    void this.sync(); // download the server's view (and roll back anything refused)
    if (!row)
      return sent.has(clientId) ? { status: 'sent', value: sent.get(clientId) } : { status: 'sent', value: null };
    if (row.status === 'failed') return { status: 'failed', error: row.error ?? '', code: row.error_code };
    if (row.status === 'conflict') return { status: 'conflict', server: row.server };
    return { status: 'pending' };
  }

  // ---- Sync issues ------------------------------------------------------------

  issues(): Promise<OutboxRow[]> {
    return this.deps.openDb().then(async (db) => (await listOutbox(db)).filter((r) => r.status !== 'pending'));
  }

  /** "Keep theirs" / "Dismiss": drop the change and show the server's data again. */
  async discard(clientId: string): Promise<void> {
    const db = await this.deps.openDb();
    await this.exclusive(async () => {
      await removeOutboxRow(db, clientId);
      await removePlaceholder(db, clientId);
    });
    await this.refreshStatus();
    await this.sync();
  }

  /** "Use mine": send the change again on top of the server's current version. */
  async overwrite(clientId: string): Promise<void> {
    const db = await this.deps.openDb();
    const row = await getOutboxRow(db, clientId);
    if (!row) return;
    await this.exclusive(() => retryWithBase(db, clientId, versionOf(row.kind, row.server) ?? row.base));
    await this.refreshStatus();
    await this.sync();
  }

  async refreshStatus(): Promise<void> {
    const db = await this.deps.openDb();
    useSyncStatus.setState(await countOutbox(db));
  }

  // ---- internals ------------------------------------------------------------------

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async pushPhase(db: LocalDb): Promise<Map<string, unknown>> {
    if (!this.userId || !this.deps.isOnline()) return new Map();
    const report = await push(db, {
      send: this.deps.send,
      now: this.now(),
      commandMaxAgeMs: await commandMaxAgeMs(db),
    });
    return report.sent;
  }

  private async runSync(): Promise<void> {
    const userId = this.userId;
    if (!userId) return;
    const db = await this.deps.openDb();
    useSyncStatus.setState({ syncing: true });
    try {
      if (!this.deps.isOnline()) return;
      const sent = await this.pushPhase(db);
      const { changed } = await pull(db, this.deps.fetchPage, { userId, now: this.now() });
      if (this.userId !== userId) return; // signed out meanwhile
      // The download replaced local rows with the server's: put back what is still waiting.
      await reapplyPending(db, await listOutbox(db, 'pending'));
      useSyncStatus.setState({ lastSyncAt: await getMeta(db, 'last_pull_at') });
      if (sent.size > 0) changed.add('outbox');
      if (changed.size > 0) this.emit(changed);
    } catch {
      // Offline or server unreachable: keep the local data; the next trigger retries.
    } finally {
      useSyncStatus.setState({ syncing: false });
      if (this.userId === userId) await this.refreshStatus().catch(() => undefined);
    }
  }

  private emit(tables: Set<string>) {
    for (const l of this.listeners) l(tables);
  }
}

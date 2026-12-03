import type { LocalDb } from './db';
import { applyServerResult, removePlaceholder, versionOf } from './ops';
import {
  getOutboxRow,
  listOutbox,
  markConflict,
  markFailed,
  markRetry,
  rebaseEntity,
  removeOutboxRow,
  type OutboxRow,
} from './outbox';

/** The server's answer to one queued change. */
export type SendResult =
  | { kind: 'ok'; value: unknown }
  /** Network down, server busy, session refreshing: keep it and try again later */
  | { kind: 'retry'; error: string }
  /** The server refused it for good (no permission, invalid, duplicate…) */
  | { kind: 'failed'; error: string; code: string | null }
  /** Someone else changed the same thing; `server` is their version */
  | { kind: 'conflict'; server: unknown };

export type SendFn = (row: OutboxRow) => Promise<SendResult>;

export interface PushOptions {
  send: SendFn;
  now: number;
  /** Fan/lamp commands older than this are not sent */
  commandMaxAgeMs: number;
}

export interface PushReport {
  /** client_id → server answer, for changes accepted in this run */
  sent: Map<string, unknown>;
  /** Something was sent, refused or dropped (the local copy needs a refresh) */
  settled: boolean;
  /** Stopped early because the server could not be reached */
  blocked: boolean;
}

export const EXPIRED_CODE = 'expired';

/** 1 s, 2 s, 4 s … up to 60 s */
export const backoffMs = (attempts: number) => Math.min(60_000, 1000 * 2 ** Math.max(0, attempts - 1));

/**
 * Send waiting changes oldest first (live sensor samples after everything else). A change that cannot reach the server
 * stops the run, so changes always arrive in the order they were made;
 * refused changes and conflicts are set aside for the user and do not block
 * the rest.
 */
export async function push(db: LocalDb, opts: PushOptions): Promise<PushReport> {
  const report: PushReport = { sent: new Map(), settled: false, blocked: false };

  // Live sensor samples go last: hours of them saved without internet must not
  // hold up a fan/lamp command or a save the user is waiting for (which could
  // even expire meanwhile). They touch nothing else, so their place is free.
  const pending = await listOutbox(db, 'pending');
  const ordered = [...pending.filter((r) => r.kind !== 'ble_samples'), ...pending.filter((r) => r.kind === 'ble_samples')];

  for (const { client_id } of ordered) {
    // Re-read: an earlier send may have rebased it, or a newer command replaced it.
    const row = await getOutboxRow(db, client_id);
    if (!row || row.status !== 'pending') continue;
    if (row.next_attempt_at > opts.now) {
      report.blocked = true;
      break;
    }

    if (row.kind === 'send_command' && opts.now - Date.parse(row.queued_at) > opts.commandMaxAgeMs) {
      await db.transaction(async (tx) => {
        await markFailed(tx, row.client_id, 'Not sent: it waited too long for internet.', EXPIRED_CODE);
        await removePlaceholder(tx, row.client_id);
      });
      report.settled = true;
      continue;
    }

    let result: SendResult;
    try {
      result = await opts.send(row);
    } catch (e) {
      result = { kind: 'retry', error: e instanceof Error ? e.message : String(e) };
    }

    switch (result.kind) {
      case 'ok': {
        const version = versionOf(row.kind, result.value);
        await db.transaction(async (tx) => {
          await applyServerResult(tx, row, result.value);
          await removeOutboxRow(tx, row.client_id);
          if (version) await rebaseEntity(tx, row.entity, row.seq, version);
        });
        report.sent.set(row.client_id, result.value);
        report.settled = true;
        break;
      }
      case 'retry':
        await markRetry(db, row.client_id, row.attempts + 1, opts.now + backoffMs(row.attempts + 1), result.error);
        report.blocked = true;
        return report;
      case 'failed':
        await db.transaction(async (tx) => {
          await markFailed(tx, row.client_id, result.error, result.code);
          if (row.kind === 'send_command') await removePlaceholder(tx, row.client_id);
        });
        report.settled = true;
        break;
      case 'conflict':
        await markConflict(db, row.client_id, result.server);
        report.settled = true;
        break;
    }
  }
  return report;
}

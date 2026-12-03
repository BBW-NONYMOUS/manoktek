/**
 * The Supabase side of sync: download pages, and send one queued change.
 * Errors are sorted into "try again later" (no connection, server busy) and
 * "refused" (permission, validation, conflict) — see push.ts.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

import { requireSupabase } from '@/lib/supabase';

import { friendlyMessage, isRetryable, RemoteError, type ErrorLike } from './errors';
import { alreadyApplied } from './ops';
import type { OpPayloads, OutboxRow } from './outbox';
import type { FetchPage } from './pull';
import type { SendResult } from './push';

type Row = Record<string, unknown>;

function refuse(error: ErrorLike, status: number | undefined, kind: OutboxRow['kind']): SendResult {
  if (isRetryable(error, status)) return { kind: 'retry', error: error.message ?? 'Connection problem' };
  return { kind: 'failed', error: friendlyMessage(error, kind), code: error.code ?? null };
}

const client = () => requireSupabase() as unknown as SupabaseClient;

export const fetchPage: FetchPage = async (spec, req) => {
  let q = client().from(spec.tbl).select(spec.select);
  if (spec.kind === 'snapshot') {
    if (spec.ownRowOnly) q = q.eq('id', req.userId);
    for (const col of spec.orderBy) q = q.order(col);
  } else {
    q = q.gte(spec.time, req.windowStart);
    if (req.since) q = q.gte(spec.cursor, req.since);
    q = q.order(spec.cursor).order('id');
  }
  const { data, error, status } = await q.range(req.offset, req.offset + req.limit - 1);
  if (error) throw new RemoteError(error.message, error.code ?? null, isRetryable(error, status));
  return (data ?? []) as unknown as Row[];
};

/**
 * An edit that came back with no row: the version check failed (or the row is
 * gone). Look at the server copy to decide: our own earlier upload, a real
 * conflict, or deleted.
 */
async function resolveMismatch(
  row: OutboxRow,
  table: string,
  id: string | number,
  idColumn = 'id',
): Promise<SendResult> {
  const { data, error, status } = await client().from(table).select('*').eq(idColumn, id).maybeSingle();
  if (error) return refuse(error, status, row.kind);
  if (!data) return { kind: 'failed', error: 'This item no longer exists on the server.', code: 'gone' };
  if (alreadyApplied(row.kind, row.payload, data)) return { kind: 'ok', value: data };
  return { kind: 'conflict', server: data };
}

async function saveRow(
  row: OutboxRow,
  table: string,
  id: string,
  isNew: boolean,
  fields: Row,
  versionColumn: string,
): Promise<SendResult> {
  const db = client();
  if (isNew) {
    const { data, error, status } = await db
      .from(table)
      .insert({ id, ...fields })
      .select('*')
      .single();
    if (!error) return { kind: 'ok', value: data };
    // Already inserted by an earlier attempt whose answer was lost.
    if (error.code === '23505' && error.message.includes(`${table}_pkey`)) return resolveMismatch(row, table, id);
    return refuse(error, status, row.kind);
  }
  let q = db.from(table).update(fields).eq('id', id);
  if (row.base) q = q.eq(versionColumn, row.base);
  const { data, error, status } = await q.select('*').maybeSingle();
  if (error) return refuse(error, status, row.kind);
  return data ? { kind: 'ok', value: data } : resolveMismatch(row, table, id);
}

export async function send(row: OutboxRow): Promise<SendResult> {
  const db = client();
  switch (row.kind) {
    case 'ack_alert': {
      const p = row.payload as OpPayloads['ack_alert'];
      const { error, status } = await db.from('alerts').update({ status: 'acknowledged' }).eq('id', p.id);
      return error ? refuse(error, status, row.kind) : { kind: 'ok', value: null };
    }
    case 'update_profile': {
      const p = row.payload as OpPayloads['update_profile'];
      const { data, error, status } = await db.from('profiles').update(p.prefs).eq('id', p.userId).select('*').single();
      return error ? refuse(error, status, row.kind) : { kind: 'ok', value: data };
    }
    case 'save_house': {
      const p = row.payload as OpPayloads['save_house'];
      return saveRow(row, 'poultry_houses', p.id, p.isNew, p.fields, 'updated_at');
    }
    case 'save_device': {
      const p = row.payload as OpPayloads['save_device'];
      return saveRow(row, 'devices', p.id, p.isNew, p.fields, 'config_updated_at');
    }
    case 'save_calibration': {
      const p = row.payload as OpPayloads['save_calibration'];
      return saveRow(row, 'devices', p.deviceId, false, p.fields, 'config_updated_at');
    }
    case 'save_alert_settings': {
      const p = row.payload as OpPayloads['save_alert_settings'];
      let q = db
        .from('alert_settings')
        .update({ ...p.patch, updated_by: p.userId })
        .eq('id', 1);
      if (row.base) q = q.eq('updated_at', row.base);
      const { data, error, status } = await q.select('*').maybeSingle();
      if (error) return refuse(error, status, row.kind);
      return data ? { kind: 'ok', value: data } : resolveMismatch(row, 'alert_settings', 1);
    }
    case 'save_thresholds': {
      const p = row.payload as OpPayloads['save_thresholds'];
      const { data, error, status } = await db.rpc('replace_thresholds', {
        p_parameter: p.parameter,
        p_bands: p.bands,
        p_expected_updated_at: row.base,
      });
      if (!error) return { kind: 'ok', value: data ?? [] };
      if (error.code !== 'MTCNF') return refuse(error, status, row.kind);
      const current = await db.from('thresholds').select('*').eq('parameter', p.parameter);
      if (current.error) return refuse(current.error, current.status, row.kind);
      return alreadyApplied(row.kind, p, current.data)
        ? { kind: 'ok', value: current.data }
        : { kind: 'conflict', server: current.data };
    }
    case 'send_command': {
      const p = row.payload as OpPayloads['send_command'];
      const { data, error, status } = await db
        .from('actuator_commands')
        .insert({
          device_id: p.deviceId,
          actuator_type: p.actuator,
          action: p.action,
          client_id: row.client_id,
          client_queued_at: row.queued_at,
        })
        .select('*')
        .single();
      if (!error) return { kind: 'ok', value: data };
      if (error.code === '23505' && error.message.includes('client_id')) {
        // Sent before; the answer was lost.
        const again = await db.from('actuator_commands').select('*').eq('client_id', row.client_id).maybeSingle();
        if (again.data) return { kind: 'ok', value: again.data };
      }
      if (error.code === 'MTEXP') return { kind: 'failed', error: error.message, code: 'expired' };
      return refuse(error, status, row.kind);
    }
    case 'ble_samples': {
      const p = row.payload as OpPayloads['ble_samples'];
      const { data, error, status } = await db.rpc('ingest_ble_samples', {
        p_device_id: p.deviceId,
        p_samples: p.samples,
      });
      return error ? refuse(error, status, row.kind) : { kind: 'ok', value: data };
    }
    case 'ble_readings': {
      const p = row.payload as OpPayloads['ble_readings'];
      const { data, error, status } = await db.rpc('ingest_ble_readings', {
        p_device_id: p.deviceId,
        p_records: p.records,
      });
      return error ? refuse(error, status, row.kind) : { kind: 'ok', value: data };
    }
  }
}

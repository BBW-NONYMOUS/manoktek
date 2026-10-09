/**
 * ManokTek device simulator — behaves like an ESP32 node and talks to the
 * real `device-api` Edge Function, so every paper scenario can be shown in the
 * app without hardware.
 *
 *   npm run simulate -- --list
 *   npm run simulate -- --scenario high-ammonia --device-id <uuid> --device-key <key>
 *   npm run simulate -- --all --dry-run           # no network, logic only
 *
 * Options
 *   --scenario <id> | --all | --list
 *   --device-id <uuid> --device-key <key>   (any registered node)
 *   --url <SUPABASE_URL>   (default: EXPO_PUBLIC_SUPABASE_URL / SUPABASE_URL from .env)
 *   --interval <seconds>   pause between 5-minute windows (default 2)
 *   --dry-run              run the device logic only, no HTTP
 *   --report               write a Markdown expected-vs-actual report to scripts/simulator/reports/
 */
import fs from 'node:fs';
import path from 'node:path';

import { Esp32Node, SAMPLES_PER_WINDOW, type ActuatorLog, type DeviceAlert, type ReadingRecord } from './esp32';
import { SCENARIOS, type Scenario, type WindowLog } from './scenarios';

try {
  process.loadEnvFile?.('.env');
} catch {
  /* no .env — fine */
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

const FIVE_MIN = 5 * 60_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class DeviceClient {
  constructor(
    private readonly url: string,
    private readonly deviceId: string,
    private readonly key: string,
    private readonly anonKey?: string,
  ) {}

  async call<T>(body: Record<string, unknown>): Promise<{ data: T; ms: number }> {
    const started = performance.now();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-device-id': this.deviceId,
      'x-device-key': this.key,
    };
    if (this.anonKey) {
      headers.apikey = this.anonKey;
      headers.Authorization = `Bearer ${this.anonKey}`;
    }
    const res = await fetch(`${this.url.replace(/\/$/, '')}/functions/v1/device-api`, { method: 'POST', headers, body: JSON.stringify(body) });
    const ms = Math.round(performance.now() - started);
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) throw new Error(`device-api ${body.action}: HTTP ${res.status} ${data.error ?? ''}`);
    return { data, ms };
  }
}

interface SyncResponse {
  readings_inserted: number;
  gaps: number;
  alerts: number;
}

async function runScenario(scenario: Scenario, opts: { client: DeviceClient | null; section: string; intervalMs: number }) {
  const node = new Esp32Node(opts.section);
  const rnd = mulberry32(7);
  const log: WindowLog[] = [];
  const queue: { record: ReadingRecord; alerts: DeviceAlert[]; logs: ActuatorLog[] }[] = [];
  const events: Record<string, unknown>[] = [];
  const { client } = opts;

  // Boot: fetch thresholds / settings / calibration (cached for offline use).
  if (client) {
    try {
      const { data } = await client.call<{ thresholds: Esp32Node['thresholds']; alert_settings: Partial<Esp32Node['settings']> }>({ action: 'config' });
      if (data.thresholds?.length) node.thresholds = data.thresholds.map((t) => ({ ...t, min_value: t.min_value === null ? null : Number(t.min_value), max_value: t.max_value === null ? null : Number(t.max_value) }));
      if (data.alert_settings) node.settings = { ...node.settings, ...pickNumbers(data.alert_settings) };
    } catch (e) {
      console.warn(`  ! config fetch failed, using cached defaults: ${(e as Error).message}`);
    }
  }

  const start = Date.now() - (scenario.windows - 1) * FIVE_MIN; // backfill so the last window ends "now"
  let wasPowered = true;

  for (let w = 0; w < scenario.windows; w++) {
    const endMs = start + w * FIVE_MIN;
    const at = new Date(endMs).toISOString();
    const powered = scenario.powered?.(w) ?? true;
    const online = powered && (scenario.online?.(w) ?? true);
    const entry: WindowLog = { index: w, at, online, powered, record: null, risk: null, fan: node.fan, lamp: node.lamp, alerts: [], logs: [], uploaded: 0, inserted: null, gaps: null, responseMs: null };

    if (!powered) {
      // Relays drop to a safe OFF state; nothing is measured or stored.
      node.fan = false;
      node.lamp = false;
      wasPowered = false;
      entry.fan = false;
      entry.lamp = false;
      log.push(entry);
      print(entry);
      continue;
    }
    if (!wasPowered) {
      events.push({ ref: `boot-${endMs}`, event_type: 'boot', details: 'Recovered after power loss (relays safe → preheat → reconnect → config → sync)', started_at: at });
      wasPowered = true;
    }

    const samples = Array.from({ length: SAMPLES_PER_WINDOW }, (_, s) => scenario.sample(w, s, rnd));
    const out = node.processWindow(samples, endMs);
    entry.record = out.record;
    entry.risk = out.classification?.overall ?? null;
    entry.alerts = out.alerts;
    entry.logs = out.logs;
    entry.fan = node.fan;
    entry.lamp = node.lamp;
    queue.push({ record: out.record, alerts: out.alerts, logs: out.logs });

    if (online && client) {
      const batch = [...queue];
      try {
        const { data, ms } = await client.call<SyncResponse>({
          action: 'sync',
          firmware_version: 'sim-1.0.0',
          readings: batch.map((b) => b.record),
          alerts: batch.flatMap((b) => b.alerts),
          actuator_logs: batch.flatMap((b) => b.logs),
          events: events.splice(0),
        });
        entry.uploaded = batch.length;
        entry.inserted = data.readings_inserted;
        entry.gaps = data.gaps;
        entry.responseMs = ms;
        queue.length = 0;

        if (scenario.resendQueue && batch.length > 1) {
          log.push(entry);
          print(entry);
          // Same queue again, as if the first HTTP response had been lost.
          const again = await client.call<SyncResponse>({ action: 'sync', readings: batch.slice(0, -1).map((b) => b.record) });
          const resend: WindowLog = { ...entry, alerts: [], logs: [], uploaded: batch.length - 1, inserted: again.data.readings_inserted, gaps: again.data.gaps, responseMs: again.ms, note: 'resend' };
          log.push(resend);
          print(resend);
          await maybePoll();
          if (w < scenario.windows - 1) await sleep(opts.intervalMs);
          continue;
        }
      } catch (e) {
        entry.note = `upload failed, kept in queue: ${(e as Error).message}`;
      }
      await maybePoll();
    } else if (online && !client) {
      entry.uploaded = queue.length;
      queue.length = 0;
    }

    log.push(entry);
    print(entry);
    if (w < scenario.windows - 1) await sleep(opts.intervalMs);

    async function maybePoll() {
      if (!scenario.pollCommands || !client) return;
      const { data } = await client.call<{ commands: { id: number; actuator_type: ActuatorLog['actuator_type']; action: 'on' | 'off'; override_until: string | null }[] }>({ action: 'poll_commands' });
      for (const cmd of data.commands) {
        const l = node.applyCommand(cmd, Date.now());
        await client.call({ action: 'sync', actuator_logs: [l] });
        await client.call({ action: 'command_result', command_id: cmd.id, status: 'executed' });
        entry.logs.push(l);
        console.log(`    ↳ executed remote command #${cmd.id}: ${cmd.actuator_type} ${cmd.action.toUpperCase()}`);
      }
    }
  }

  // Manual-override demo: keep polling quickly so app commands feel instant.
  if (scenario.pollCommands && client) {
    console.log('  Polling for app commands for 60 s — toggle a control in the app now…');
    const until = Date.now() + 60_000;
    const last = log[log.length - 1];
    while (Date.now() < until) {
      const { data } = await client.call<{ commands: { id: number; actuator_type: ActuatorLog['actuator_type']; action: 'on' | 'off'; override_until: string | null }[] }>({ action: 'poll_commands' });
      for (const cmd of data.commands) {
        const l = node.applyCommand(cmd, Date.now());
        await client.call({ action: 'sync', actuator_logs: [l] });
        const { ms } = await client.call({ action: 'command_result', command_id: cmd.id, status: 'executed' });
        last.logs.push(l);
        console.log(`    ↳ executed remote command #${cmd.id}: ${cmd.actuator_type} ${cmd.action.toUpperCase()} (${ms} ms)`);
      }
      await sleep(2000);
    }
  }

  return log;
}

function pickNumbers(o: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'number' || (typeof v === 'string' && v !== '' && !Number.isNaN(Number(v)))).map(([k, v]) => [k, Number(v)]));
}

function fmt(v: number | null | undefined, unit: string) {
  return v === null || v === undefined ? '—' : `${v}${unit}`;
}

function print(e: WindowLog) {
  const time = e.at.slice(11, 16);
  if (!e.powered) return console.log(`  [${e.index}] ${time}  ⏻ POWER OFF — no reading, no heartbeat`);
  const r = e.record;
  const reading = r ? `${fmt(r.temperature, '°C')} ${fmt(r.humidity, '%')} ${r.below_detection ? '<5ppm' : fmt(r.ammonia_ppm, 'ppm')} [${r.dht_status}/${r.ammonia_status}]` : '';
  const net = e.note === 'resend' ? `RESEND ${e.uploaded} → inserted ${e.inserted}` : e.online ? (e.inserted !== null ? `sent ${e.uploaded} → inserted ${e.inserted}${e.gaps ? `, gaps ${e.gaps}` : ''} (${e.responseMs} ms)` : 'online') : `OFFLINE (queued)`;
  const acts = `fan:${e.fan ? 'ON' : 'off'} lamp:${e.lamp ? 'ON' : 'off'}`;
  console.log(`  [${e.index}] ${time}  ${reading}  risk:${e.risk ?? '—'}  ${acts}  ${net}`);
  for (const a of e.alerts) console.log(`      ⚠ ${a.alert_type}${a.is_critical ? ' CRITICAL' : ''} ${a.risk_level}: ${a.message}`);
  for (const l of e.logs) console.log(`      ⚙ ${l.actuator_type} ${l.action.toUpperCase()} (${l.trigger_source}) — ${l.reason}`);
  if (e.note && e.note !== 'resend') console.log(`      ! ${e.note}`);
}

function report(scenario: Scenario, log: WindowLog[], checks: { label: string; pass: boolean }[], mode: string) {
  const rows = log.map((e) => {
    const r = e.record;
    return `| ${e.index} | ${e.at.slice(11, 19)} | ${r ? `${fmt(r.temperature, '')} / ${fmt(r.humidity, '')} / ${r.below_detection ? '<5' : fmt(r.ammonia_ppm, '')}` : '—'} | ${r ? `${r.dht_status}/${r.ammonia_status}` : e.powered ? '—' : 'no power'} | ${e.risk ?? '—'} | ${e.logs.map((l) => `${l.actuator_type} ${l.action}`).join(', ') || '—'} | ${e.alerts.map((a) => `${a.alert_type}${a.is_critical ? '(critical)' : ''} ${a.risk_level}`).join(', ') || '—'} | ${e.online ? 'online' : 'offline'} | ${e.responseMs ?? '—'} | ${e.inserted ?? '—'}${e.note === 'resend' ? ' (resend)' : ''} |`;
  });
  return [
    `# ${scenario.title}`,
    '',
    `Run: ${new Date().toISOString()} · mode: ${mode}`,
    '',
    scenario.description,
    '',
    '## Expected',
    ...scenario.expected.map((x) => `- ${x}`),
    '',
    '## Actual (checks)',
    ...checks.map((c) => `- ${c.pass ? '✅' : '❌'} ${c.label}`),
    '',
    '## Timeline',
    '| # | Time (UTC) | T °C / H % / NH₃ ppm | Validation | Risk | Actuator response | Alerts / notification | Device | Response ms | DB rows inserted |',
    '|---|---|---|---|---|---|---|---|---|---|',
    ...rows,
    '',
  ].join('\n');
}

async function main() {
  if (flag('list')) {
    for (const s of SCENARIOS) console.log(`${s.id.padEnd(18)} ${s.title}`);
    return;
  }
  const chosen = flag('all') ? SCENARIOS : SCENARIOS.filter((s) => s.id === arg('scenario'));
  if (chosen.length === 0) {
    console.error('Choose --scenario <id> (see --list) or --all');
    process.exit(1);
  }

  const deviceId = arg('device-id');
  const key = arg('device-key');
  const url = arg('url') ?? process.env.SUPABASE_URL ?? process.env.EXPO_PUBLIC_SUPABASE_URL;
  const anon = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  const dry = flag('dry-run') || !url;
  if (!url && !flag('dry-run')) console.warn('No Supabase URL configured → running as --dry-run (device logic only).');
  if (!dry && (!deviceId || !key)) {
    console.error('Supply --device-id and --device-key for a registered node, or use --dry-run.');
    process.exit(1);
  }
  const client = dry ? null : new DeviceClient(url!, deviceId!, key!, anon);
  const intervalMs = Number(arg('interval') ?? (dry ? 0 : 2)) * 1000;

  let failed = 0;
  for (const scenario of chosen) {
    console.log(`\n▶ ${scenario.title} (${scenario.id}) — ${scenario.description}`);
    const log = await runScenario(scenario, { client, section: 'this section', intervalMs });
    const checks = scenario.checks(log).filter((c) => client || !/Server|inserted|Queue uploaded|data gap|Re-upload/i.test(c.label));
    for (const c of checks) console.log(`  ${c.pass ? '✅' : '❌'} ${c.label}`);
    failed += checks.filter((c) => !c.pass).length;

    if (flag('report')) {
      const dir = path.join('scripts', 'simulator', 'reports');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${scenario.id}-${Date.now()}.md`);
      fs.writeFileSync(file, report(scenario, log, checks, client ? 'live' : 'dry-run'));
      console.log(`  report → ${file}`);
    }
  }
  if (failed) {
    console.error(`\n${failed} check(s) failed`);
    process.exit(1);
  }
  console.log('\nAll checks passed.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

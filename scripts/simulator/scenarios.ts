/**
 * The paper's test scenarios, each with the expected outcome and automatic
 * checks so the report records expected vs. actual.
 */
import type { ActuatorLog, DeviceAlert, RawSample, ReadingRecord } from './esp32';

export interface WindowLog {
  index: number;
  at: string;
  online: boolean;
  powered: boolean;
  record: ReadingRecord | null;
  risk: string | null;
  fan: boolean;
  lamp: boolean;
  alerts: DeviceAlert[];
  logs: ActuatorLog[];
  uploaded: number; // records sent in this cycle (0 when offline)
  inserted: number | null; // server: new rows (duplicates are ignored)
  gaps: number | null; // server: data gaps detected
  responseMs: number | null;
  note?: string;
}

export interface Check {
  label: string;
  pass: boolean;
}

export interface Scenario {
  id: string;
  title: string;
  description: string;
  windows: number;
  sample: (w: number, s: number, rnd: () => number) => RawSample;
  /** false = Wi-Fi/internet down during window w */
  online?: (w: number) => boolean;
  /** false = power cut during window w (no sensing, no record, no heartbeat) */
  powered?: (w: number) => boolean;
  /** Re-upload the offline queue a second time to prove duplicates are ignored */
  resendQueue?: boolean;
  /** Poll and execute remote manual commands each cycle */
  pollCommands?: boolean;
  expected: string[];
  checks: (log: WindowLog[]) => Check[];
}

const noise = (rnd: () => number, amp: number) => (rnd() - 0.5) * 2 * amp;
const normal = (rnd: () => number): RawSample => ({
  temperature: 30 + noise(rnd, 0.3),
  humidity: 60 + noise(rnd, 1.5),
  ammonia: 8 + noise(rnd, 0.8),
});

const healthAlerts = (log: WindowLog[]) => log.flatMap((w) => w.alerts.filter((a) => a.alert_type === 'health'));
const firstHealthAlertWindow = (log: WindowLog[], critical = false) =>
  log.findIndex((w) => w.alerts.some((a) => a.alert_type === 'health' && a.is_critical === critical));
const actuatorTurned = (log: WindowLog[], type: string, action: 'on' | 'off') =>
  log.some((w) => w.logs.some((l) => l.actuator_type === type && l.action === action && l.trigger_source === 'automatic'));
const maxRisk = (log: WindowLog[]) => (log.some((w) => w.risk === 'high') ? 'high' : log.some((w) => w.risk === 'moderate') ? 'moderate' : 'low');

export const SCENARIOS: Scenario[] = [
  {
    id: 'normal',
    title: 'Normal conditions',
    description: 'All parameters inside the safe range.',
    windows: 4,
    sample: (_w, _s, rnd) => normal(rnd),
    expected: ['Every record Valid and Low', 'No alerts', 'Fan and heat lamp stay OFF'],
    checks: (log) => [
      { label: 'All records valid', pass: log.every((w) => w.record?.dht_status === 'valid' && w.record?.ammonia_status === 'valid') },
      { label: 'Risk stays Low', pass: maxRisk(log) === 'low' },
      { label: 'No alerts', pass: log.every((w) => w.alerts.length === 0) },
      { label: 'No actuator changes', pass: log.every((w) => w.logs.length === 0) },
    ],
  },
  {
    id: 'high-temp',
    title: 'High temperature',
    description: 'Temperature climbs to ~36.5 °C and stays there.',
    windows: 5,
    sample: (w, _s, rnd) => ({ ...normal(rnd), temperature: (w === 0 ? 31 : 36.5) + noise(rnd, 0.3) }),
    expected: ['Risk High from window 2', 'CRITICAL alert (3 raw High samples)', 'Standard High alert after 2 consecutive records', 'Exhaust fan ON automatically'],
    checks: (log) => [
      { label: 'Risk reaches High', pass: maxRisk(log) === 'high' },
      { label: 'Critical alert raised', pass: firstHealthAlertWindow(log, true) >= 0 },
      { label: 'Standard alert only after 2 consecutive High records', pass: firstHealthAlertWindow(log) === 2 },
      { label: 'Fan turned ON automatically', pass: actuatorTurned(log, 'exhaust_fan', 'on') },
    ],
  },
  {
    id: 'low-temp',
    title: 'Low temperature',
    description: 'A cold night: temperature drops to ~24.5 °C.',
    windows: 4,
    sample: (_w, _s, rnd) => ({ ...normal(rnd), temperature: 24.5 + noise(rnd, 0.3) }),
    expected: ['Risk High (too cold)', 'Heat lamp ON automatically', 'Fan stays OFF', 'Alert after 2 records'],
    checks: (log) => [
      { label: 'Risk High', pass: maxRisk(log) === 'high' },
      { label: 'Heat lamp ON', pass: actuatorTurned(log, 'heat_lamp', 'on') },
      { label: 'Fan not turned on', pass: !actuatorTurned(log, 'exhaust_fan', 'on') },
      { label: 'Alert at 2nd record', pass: firstHealthAlertWindow(log) === 1 },
    ],
  },
  {
    id: 'high-humidity',
    title: 'High humidity',
    description: 'Wet litter / leaking drinkers push humidity to ~85%.',
    windows: 4,
    sample: (_w, _s, rnd) => ({ ...normal(rnd), humidity: 85 + noise(rnd, 1) }),
    expected: ['Risk High', 'Exhaust fan ON', 'Alert after 2 records'],
    checks: (log) => [
      { label: 'Risk High', pass: maxRisk(log) === 'high' },
      { label: 'Fan ON', pass: actuatorTurned(log, 'exhaust_fan', 'on') },
      { label: 'Humidity alert raised', pass: healthAlerts(log).some((a) => a.parameter === 'humidity') },
    ],
  },
  {
    id: 'high-ammonia',
    title: 'Excessive ammonia',
    description: 'Ammonia rises to ~28 ppm in this section.',
    windows: 4,
    sample: (_w, _s, rnd) => ({ ...normal(rnd), ammonia: 28 + noise(rnd, 1) }),
    expected: ['Risk High', 'Exhaust fan ON', '"HIGH — Ammonia … Exhaust fan turned ON automatically." notification'],
    checks: (log) => [
      { label: 'Risk High', pass: maxRisk(log) === 'high' },
      { label: 'Fan ON', pass: actuatorTurned(log, 'exhaust_fan', 'on') },
      { label: 'Ammonia alert raised', pass: healthAlerts(log).some((a) => a.parameter === 'ammonia' && a.risk_level === 'high') },
    ],
  },
  {
    id: 'contrasting',
    title: 'Contrasting sensor results (conflict)',
    description: 'Cold (~25 °C) AND high ammonia (~28 ppm) at the same time.',
    windows: 4,
    sample: (_w, _s, rnd) => ({ ...normal(rnd), temperature: 25 + noise(rnd, 0.3), ammonia: 28 + noise(rnd, 1) }),
    expected: ['Fan AND heat lamp both ON', 'Conflict warning asking for a manual check'],
    checks: (log) => [
      { label: 'Fan ON', pass: actuatorTurned(log, 'exhaust_fan', 'on') },
      { label: 'Heat lamp ON', pass: actuatorTurned(log, 'heat_lamp', 'on') },
      { label: 'Conflict alert raised', pass: log.some((w) => w.alerts.some((a) => a.alert_type === 'conflict')) },
    ],
  },
  {
    id: 'fluctuation',
    title: 'Temporary fluctuation (must NOT alert)',
    description: 'One record is briefly warm (33.5 °C) and two raw samples spike to 36 °C; everything else is normal.',
    windows: 5,
    sample: (w, s, rnd) => {
      const base = normal(rnd);
      if (w === 2) base.temperature = 33.5 + noise(rnd, 0.2);
      if (w === 3 && (s === 10 || s === 11)) base.temperature = 36; // only 2 consecutive → not critical
      return base;
    },
    expected: ['One Moderate record', 'NO alert (needs 2 consecutive records)', 'NO critical alert (needs 3 consecutive raw readings)'],
    checks: (log) => [
      { label: 'A Moderate record was seen', pass: log.some((w) => w.risk === 'moderate') },
      { label: 'No health alerts', pass: healthAlerts(log).length === 0 },
    ],
  },
  {
    id: 'persistent',
    title: 'Persistent hazard (must alert)',
    description: 'Moderate heat (~33.5 °C) for several records in a row.',
    windows: 4,
    sample: (_w, _s, rnd) => ({ ...normal(rnd), temperature: 33.5 + noise(rnd, 0.2) }),
    expected: ['Moderate alert raised exactly at the 2nd consecutive record', 'Only one alert for the episode'],
    checks: (log) => [
      { label: 'Alert at 2nd record', pass: firstHealthAlertWindow(log) === 1 },
      { label: 'Exactly one alert', pass: healthAlerts(log).length === 1 },
    ],
  },
  {
    id: 'sensor-disconnect',
    title: 'Sensor disconnection',
    description: 'The DHT22 cable comes loose in windows 2–3 (read failures), then is reconnected.',
    windows: 5,
    sample: (w, s, rnd) => {
      const base = normal(rnd);
      if (w === 1 || w === 2) {
        base.temperature = s % 3 === 0 ? base.temperature : NaN; // mostly failures
        base.humidity = s % 3 === 0 ? base.humidity : NaN;
      }
      return base;
    },
    expected: ['Records marked Incomplete/Invalid', 'Device warning (not a poultry-health alert)', 'Incomplete records excluded from risk'],
    checks: (log) => [
      { label: 'Non-valid DHT records', pass: log.some((w) => w.record && w.record.dht_status !== 'valid') },
      { label: 'Device warning raised', pass: log.some((w) => w.alerts.some((a) => a.alert_type === 'device')) },
      { label: 'No health alerts', pass: healthAlerts(log).length === 0 },
    ],
  },
  {
    id: 'internet',
    title: 'Internet interruption and recovery',
    description: 'Wi-Fi drops for windows 2–4 while ammonia rises; the node keeps sensing and controlling, then syncs.',
    windows: 6,
    online: (w) => w < 1 || w > 3,
    sample: (w, _s, rnd) => ({ ...normal(rnd), ammonia: (w >= 1 ? 27 : 9) + noise(rnd, 0.8) }),
    expected: ['Fan turns ON while offline (local control)', 'Queued records uploaded in order on reconnect', 'No duplicates'],
    checks: (log) => [
      { label: 'Fan ON during the outage', pass: log.some((w) => !w.online && w.logs.some((l) => l.actuator_type === 'exhaust_fan' && l.action === 'on')) },
      { label: 'Queue uploaded after reconnect', pass: log.some((w) => w.online && w.uploaded > 1) },
      { label: 'Server inserted every queued record once', pass: log.filter((w) => w.inserted !== null).every((w) => w.inserted === w.uploaded || w.note === 'resend') },
    ],
  },
  {
    id: 'power',
    title: 'Power interruption (visible gap)',
    description: 'Power is cut for windows 3–6. No readings exist for that time — and none are invented.',
    windows: 8,
    powered: (w) => w < 2 || w > 5,
    sample: (_w, _s, rnd) => normal(rnd),
    expected: ['No records during the outage', 'Boot event on power return', 'Server logs a data gap (chart shows a break)'],
    checks: (log) => [
      { label: 'No records while unpowered', pass: log.filter((w) => !w.powered).every((w) => w.record === null) },
      { label: 'Server detected a data gap', pass: log.some((w) => (w.gaps ?? 0) > 0) },
    ],
  },
  {
    id: 'offline-sync',
    title: 'Offline sync without duplicates',
    description: 'Records are queued offline, uploaded, then the same queue is uploaded AGAIN (as after a lost HTTP response).',
    windows: 5,
    online: (w) => w === 0 || w === 4,
    resendQueue: true,
    sample: (_w, _s, rnd) => normal(rnd),
    expected: ['First upload inserts every queued record', 'Second upload inserts 0 (unique device_id + recorded_at)'],
    checks: (log) => [
      { label: 'Re-upload inserted nothing', pass: log.some((w) => w.note === 'resend' && w.inserted === 0) },
    ],
  },
  {
    id: 'auto-actuator',
    title: 'Automatic actuator response',
    description: 'Ammonia rises to High, then falls back; the fan turns on, runs its minimum time, then turns off with hysteresis.',
    windows: 7,
    sample: (w, _s, rnd) => ({ ...normal(rnd), ammonia: (w >= 1 && w <= 3 ? 27 : w === 4 ? 14.5 : 9) + noise(rnd, 0.5) }),
    expected: ['Fan ON when ammonia is High', 'Fan stays ON at 14.5 ppm (inside hysteresis margin)', 'Fan OFF once ammonia ≤ 13 ppm'],
    checks: (log) => {
      const onAt = log.findIndex((w) => w.logs.some((l) => l.actuator_type === 'exhaust_fan' && l.action === 'on'));
      const offAt = log.findIndex((w) => w.logs.some((l) => l.actuator_type === 'exhaust_fan' && l.action === 'off'));
      return [
        { label: 'Fan turned ON', pass: onAt >= 0 },
        { label: 'Fan not turned off inside the margin (window 5)', pass: offAt !== 4 },
        { label: 'Fan turned OFF afterwards', pass: offAt > onAt },
      ];
    },
  },
  {
    id: 'manual-override',
    title: 'Manual override',
    description: 'Normal conditions; the node polls for remote commands every cycle. Toggle the fan or LED in the app while this runs.',
    windows: 12,
    pollCommands: true,
    sample: (_w, _s, rnd) => normal(rnd),
    expected: ['App shows Pending → Done', 'Actuator log with trigger_source = manual and the user id'],
    checks: (log) => [{ label: 'At least one command executed (toggle in the app)', pass: log.some((w) => w.logs.some((l) => l.trigger_source === 'manual')) }],
  },
];

/**
 * Reference implementation of the ESP32 node logic (mirrors the firmware
 * contract in docs/firmware-contract.md). The simulator runs it so every test
 * scenario can be demonstrated without hardware; it is also unit-tested.
 *
 *  - 30 sample sets per 5-minute window (one every 10 s)
 *  - invalid / missing / frozen / out-of-range samples are excluded
 *  - ≥ 24 valid (80%) → median becomes the validated record, else Incomplete
 *  - rule-based classification with the server thresholds (cached offline)
 *  - standard confirmation: N consecutive abnormal records (default 2)
 *  - critical: K consecutive raw High samples within ~30 s (default 3)
 *  - actuators with hysteresis + minimum run time; LED is manual only
 */
import {
  classifyReading,
  classifyValue,
  DEFAULT_THRESHOLDS,
  isConflict,
  type Parameter,
  type ReadingClassification,
  type RiskLevel,
  type ThresholdBand,
} from '../../src/shared/risk';

export const SAMPLES_PER_WINDOW = 30;
export const MIN_VALID = 24;
export const SAMPLE_INTERVAL_S = 10;
/** Identical consecutive samples beyond this count are treated as a frozen sensor. */
export const FROZEN_RUN = 6;

/** Physical sensor ranges (DHT22 datasheet; MQ-137 usable range). */
const RANGE: Record<Parameter, [number, number]> = {
  temperature: [-40, 80],
  humidity: [0, 100],
  ammonia: [0, 500],
};

export type Validation = 'valid' | 'invalid' | 'incomplete';

export interface RawSample {
  temperature: number; // NaN = read failure
  humidity: number;
  ammonia: number;
}

export interface WindowResult {
  value: number | null;
  validCount: number;
  status: Validation;
}

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Validate one parameter's 30 samples and reduce them to the median. */
export function validateWindow(samples: number[], parameter: Parameter): WindowResult {
  const [lo, hi] = RANGE[parameter];
  const ok = samples.map((v) => Number.isFinite(v) && v >= lo && v <= hi);

  // Frozen sensor: the same exact value repeated FROZEN_RUN+ times in a row.
  let run = 1;
  for (let i = 1; i < samples.length; i++) {
    run = samples[i] === samples[i - 1] && Number.isFinite(samples[i]) ? run + 1 : 1;
    if (run >= FROZEN_RUN) for (let j = i - run + 1; j <= i; j++) ok[j] = false;
  }

  const valid = samples.filter((_, i) => ok[i]);
  if (valid.length === 0) return { value: null, validCount: 0, status: 'invalid' };
  if (valid.length < MIN_VALID) return { value: Math.round(median(valid) * 100) / 100, validCount: valid.length, status: 'incomplete' };
  return { value: Math.round(median(valid) * 100) / 100, validCount: valid.length, status: 'valid' };
}

export interface Settings {
  standard_confirm_records: number;
  critical_confirm_readings: number;
  critical_window_seconds: number;
  min_run_minutes: number;
  temp_hysteresis: number;
  humidity_hysteresis: number;
  ammonia_hysteresis: number;
}

export const DEFAULT_SETTINGS: Settings = {
  standard_confirm_records: 2,
  critical_confirm_readings: 3,
  critical_window_seconds: 30,
  min_run_minutes: 5,
  temp_hysteresis: 1,
  humidity_hysteresis: 3,
  ammonia_hysteresis: 2,
};

export interface DeviceAlert {
  ref: string;
  alert_type: 'health' | 'device' | 'conflict' | 'actuator';
  parameter: Parameter | null;
  risk_level: RiskLevel;
  is_critical: boolean;
  observed_value: number | null;
  message: string;
  recorded_at: string | null;
  created_at: string;
}

export interface ActuatorLog {
  actuator_type: 'exhaust_fan' | 'heat_lamp' | 'led_light';
  action: 'on' | 'off';
  trigger_source: 'automatic' | 'manual';
  command_id?: number | null;
  reason: string;
  executed_at: string;
}

export interface ReadingRecord {
  recorded_at: string;
  temperature: number | null;
  humidity: number | null;
  dht_status: Validation;
  dht_valid_samples: number;
  ammonia_ppm: number | null;
  below_detection: boolean;
  ammonia_status: Validation;
  ammonia_valid_samples: number;
}

export interface WindowOutput {
  record: ReadingRecord;
  classification: ReadingClassification | null;
  alerts: DeviceAlert[];
  logs: ActuatorLog[];
}

const LABEL: Record<Parameter, string> = { temperature: 'Temperature', humidity: 'Humidity', ammonia: 'Ammonia' };
const UNIT: Record<Parameter, string> = { temperature: '°C', humidity: '%', ammonia: 'ppm' };

/** One ESP32 node's state machine. */
export class Esp32Node {
  thresholds: ThresholdBand[] = [...DEFAULT_THRESHOLDS];
  settings: Settings = { ...DEFAULT_SETTINGS };
  fan = false;
  lamp = false;
  led = false;
  private fanSince = 0;
  private lampSince = 0;
  private abnormalStreak: Record<Parameter, number> = { temperature: 0, humidity: 0, ammonia: 0 };
  private alerted: Record<Parameter, RiskLevel | null> = { temperature: null, humidity: null, ammonia: null };
  private criticalAlerted: Record<Parameter, boolean> = { temperature: false, humidity: false, ammonia: false };
  private conflictAlerted = false;
  private sensorFaultAlerted = false;
  private manualUntil: Record<'exhaust_fan' | 'heat_lamp', number> = { exhaust_fan: 0, heat_lamp: 0 };
  private seq = 0;

  constructor(
    public readonly sectionName: string,
    private readonly refPrefix = `sim-${Date.now().toString(36)}`,
  ) {}

  private ref(kind: string) {
    return `${this.refPrefix}-${kind}-${++this.seq}`;
  }

  /** Process one 5-minute window of raw samples ending at `endMs`. */
  processWindow(samples: RawSample[], endMs: number): WindowOutput {
    const at = new Date(endMs).toISOString();
    const t = validateWindow(samples.map((s) => s.temperature), 'temperature');
    const h = validateWindow(samples.map((s) => s.humidity), 'humidity');
    const a = validateWindow(samples.map((s) => s.ammonia), 'ammonia');
    const dhtStatus: Validation = t.status === 'valid' && h.status === 'valid' ? 'valid' : t.status === 'invalid' || h.status === 'invalid' ? 'invalid' : 'incomplete';

    const record: ReadingRecord = {
      recorded_at: at,
      temperature: dhtStatus === 'invalid' ? null : t.value,
      humidity: dhtStatus === 'invalid' ? null : h.value,
      dht_status: dhtStatus,
      dht_valid_samples: Math.min(t.validCount, h.validCount),
      ammonia_ppm: a.value,
      below_detection: a.value !== null && a.value < 5,
      ammonia_status: a.status,
      ammonia_valid_samples: a.validCount,
    };

    const alerts: DeviceAlert[] = [];
    const logs: ActuatorLog[] = [];

    // Invalid sensor data → device warning, never a poultry-health alert.
    if (dhtStatus !== 'valid' || a.status !== 'valid') {
      if (!this.sensorFaultAlerted) {
        this.sensorFaultAlerted = true;
        const which = dhtStatus !== 'valid' ? 'temperature/humidity (DHT22)' : 'ammonia (MQ-137)';
        alerts.push({
          ref: this.ref('device'),
          alert_type: 'device',
          parameter: null,
          risk_level: 'moderate',
          is_critical: false,
          observed_value: null,
          message: `${this.sectionName} sensor is giving bad ${which} readings. Check the sensor and its cable.`,
          recorded_at: null,
          created_at: at,
        });
      }
    } else {
      this.sensorFaultAlerted = false;
    }

    // Critical fast rule on raw samples (works even inside an incomplete window).
    for (const p of ['temperature', 'humidity', 'ammonia'] as Parameter[]) {
      const crit = this.criticalRun(samples.map((s) => s[p]), p);
      if (crit !== null && !this.criticalAlerted[p]) {
        this.criticalAlerted[p] = true;
        alerts.push({
          ref: this.ref('critical'),
          alert_type: 'health',
          parameter: p,
          risk_level: 'high',
          is_critical: true,
          observed_value: crit,
          message: `CRITICAL — ${LABEL[p]} ${crit} ${UNIT[p]} in ${this.sectionName}. Act now.`,
          recorded_at: null,
          created_at: at,
        });
      }
    }

    // Only validated records take part in risk classification.
    const usable = {
      temperature: dhtStatus === 'valid' ? t.value : null,
      humidity: dhtStatus === 'valid' ? h.value : null,
      ammonia: a.status === 'valid' ? a.value : null,
    };
    const c = classifyReading(
      { temperature: usable.temperature, humidity: usable.humidity, ammonia: usable.ammonia, ammoniaBelowDetection: record.below_detection },
      this.thresholds,
    );

    for (const p of ['temperature', 'humidity', 'ammonia'] as Parameter[]) {
      const r = c[p];
      if (r.level === null) continue; // unknown → keep streak as is
      if (r.level === 'low') {
        this.abnormalStreak[p] = 0;
        this.alerted[p] = null;
        this.criticalAlerted[p] = false;
        continue;
      }
      this.abnormalStreak[p]++;
      const confirmed = this.abnormalStreak[p] >= this.settings.standard_confirm_records;
      const escalated = this.alerted[p] === 'moderate' && r.level === 'high';
      if (confirmed && (this.alerted[p] === null || escalated)) {
        this.alerted[p] = r.level;
        alerts.push({
          ref: this.ref('health'),
          alert_type: 'health',
          parameter: p,
          risk_level: r.level,
          is_critical: false,
          observed_value: r.value,
          message: `${r.level.toUpperCase()} — ${describe(p, r.direction)} in ${this.sectionName} (${r.value} ${UNIT[p]}).`,
          recorded_at: at,
          created_at: at,
        });
      }
    }

    // Actuators (local control — works with no internet).
    const wantFan =
      (c.temperature.direction === 'high' && c.temperature.level === 'high') ||
      (c.humidity.direction === 'high' && c.humidity.level === 'high') ||
      (c.ammonia.direction === 'high' && c.ammonia.level === 'high');
    const wantLamp = c.temperature.direction === 'low' && c.temperature.level !== null && c.temperature.level !== 'low';

    this.drive('exhaust_fan', wantFan, () => this.fanCanStop(usable), endMs, logs, wantFan ? fanReason(c) : 'Conditions back to normal');
    this.drive('heat_lamp', wantLamp, () => this.lampCanStop(usable), endMs, logs, wantLamp ? 'Low temperature' : 'Temperature back to normal');

    if (isConflict(c)) {
      if (!this.conflictAlerted) {
        this.conflictAlerted = true;
        alerts.push({
          ref: this.ref('conflict'),
          alert_type: 'conflict',
          parameter: null,
          risk_level: 'high',
          is_critical: false,
          observed_value: null,
          message: `Cold air and stale air at the same time in ${this.sectionName}. Fan and heat lamp are both ON — please check the house in person.`,
          recorded_at: at,
          created_at: at,
        });
      }
    } else {
      this.conflictAlerted = false;
    }

    // Tell the farmer what the automation did, in the same alert as the hazard.
    const fanOn = logs.find((l) => l.actuator_type === 'exhaust_fan' && l.action === 'on');
    const healthHigh = alerts.find((x) => x.alert_type === 'health' && x.risk_level === 'high' && !x.is_critical);
    if (fanOn && healthHigh) healthHigh.message += ' Exhaust fan turned ON automatically.';

    return { record, classification: dhtStatus === 'invalid' && a.status === 'invalid' ? null : c, alerts, logs };
  }

  /** Apply a remote manual override command. */
  applyCommand(cmd: { id: number; actuator_type: ActuatorLog['actuator_type']; action: 'on' | 'off'; override_until: string | null }, nowMs: number): ActuatorLog {
    const on = cmd.action === 'on';
    if (cmd.actuator_type === 'led_light') this.led = on;
    else {
      if (cmd.actuator_type === 'exhaust_fan') {
        this.fan = on;
        this.fanSince = nowMs;
      } else {
        this.lamp = on;
        this.lampSince = nowMs;
      }
      this.manualUntil[cmd.actuator_type] = cmd.override_until ? Date.parse(cmd.override_until) : nowMs + 30 * 60_000;
    }
    return { actuator_type: cmd.actuator_type, action: cmd.action, trigger_source: 'manual', command_id: cmd.id, reason: 'Manual override from app', executed_at: new Date(nowMs).toISOString() };
  }

  private drive(
    type: 'exhaust_fan' | 'heat_lamp',
    want: boolean,
    canStop: () => boolean,
    nowMs: number,
    logs: ActuatorLog[],
    why: string,
  ) {
    if (nowMs < this.manualUntil[type]) return; // manual override in force
    const isOn = type === 'exhaust_fan' ? this.fan : this.lamp;
    const since = type === 'exhaust_fan' ? this.fanSince : this.lampSince;
    const set = (on: boolean) => {
      if (type === 'exhaust_fan') {
        this.fan = on;
        this.fanSince = nowMs;
      } else {
        this.lamp = on;
        this.lampSince = nowMs;
      }
      logs.push({ actuator_type: type, action: on ? 'on' : 'off', trigger_source: 'automatic', reason: why, executed_at: new Date(nowMs).toISOString() });
    };
    if (want && !isOn) set(true);
    else if (!want && isOn) {
      const ranLongEnough = nowMs - since >= this.settings.min_run_minutes * 60_000;
      if (ranLongEnough && canStop()) set(false);
    }
  }

  /** Hysteresis: only stop the fan once values are back inside the safe band by a margin. */
  private fanCanStop(v: { temperature: number | null; humidity: number | null; ammonia: number | null }) {
    const safe = (p: Parameter) => this.thresholds.find((b) => b.parameter === p && b.risk_level === 'low');
    const below = (p: Parameter, value: number | null, margin: number) => {
      const max = safe(p)?.max_value;
      return value === null || max === null || max === undefined || value <= max - margin;
    };
    return (
      below('temperature', v.temperature, this.settings.temp_hysteresis) &&
      below('humidity', v.humidity, this.settings.humidity_hysteresis) &&
      below('ammonia', v.ammonia, this.settings.ammonia_hysteresis)
    );
  }

  private lampCanStop(v: { temperature: number | null }) {
    const min = this.thresholds.find((b) => b.parameter === 'temperature' && b.risk_level === 'low')?.min_value;
    return v.temperature === null || min === null || min === undefined || v.temperature >= min + this.settings.temp_hysteresis;
  }

  /**
   * K consecutive raw samples at High → the High value, else null. Samples are
   * 10 s apart, so K = 3 spans ~30 s (the configured critical window).
   */
  private criticalRun(values: number[], p: Parameter): number | null {
    const k = Math.max(this.settings.critical_confirm_readings, 1);
    const bands = this.thresholds.filter((b) => b.parameter === p);
    const [lo, hi] = RANGE[p];
    let run = 0;
    for (const v of values) {
      const high = Number.isFinite(v) && v >= lo && v <= hi && classifyValue(v, bands).level === 'high';
      run = high ? run + 1 : 0;
      if (run >= k) return Math.round(v * 10) / 10;
    }
    return null;
  }
}

function describe(p: Parameter, d: string | null): string {
  if (p === 'temperature') return d === 'low' ? 'Too cold' : 'Too hot';
  if (p === 'humidity') return d === 'low' ? 'Air is too dry' : 'Air is too damp';
  return 'Ammonia is too high';
}

function fanReason(c: ReadingClassification): string {
  const parts: string[] = [];
  if (c.temperature.direction === 'high' && c.temperature.level === 'high') parts.push('High temperature');
  if (c.humidity.direction === 'high' && c.humidity.level === 'high') parts.push('High humidity');
  if (c.ammonia.direction === 'high' && c.ammonia.level === 'high') parts.push('High ammonia');
  return parts.join(', ') || 'High risk';
}

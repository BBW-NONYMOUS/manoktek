/**
 * The ONLY place that knows the ESP32's Bluetooth message format:
 *
 *   {"id":"MANOKTEK-ESP32-001","t":28.5,"h":65.2,"nh3":12.4}
 *
 * `id` is the optional serial key id; `t` °C, `h` %RH, `nh3` ppm unless
 * `nh3_est` is true (uncalibrated ADC test scale); `nh3_raw` is raw ADC. A missing,
 * null or non-number value is a read failure (NaN), as in the firmware.
 * The reference sketch's `gas_ppm_est` is always an uncalibrated estimate.
 */
import type { RawSample } from '@/shared/risk';

const AMMONIA_DIAGNOSTICS = [
  'CAL REQUIRED', 'CALIBRATING', 'INPUT LOW', 'INPUT HIGH',
  'UNSTABLE', 'CONFIG ERROR', 'VOLTAGE ERROR', 'STARTING',
] as const;
type AmmoniaDiagnostic = (typeof AMMONIA_DIAGNOSTICS)[number];

export interface BleSample extends RawSample {
  serial: string | null;
  lightRawAdc?: number;
  isDark?: boolean;
  fanOn?: boolean;
  bulbOn?: boolean;
  fanManual?: boolean;
  bulbManual?: boolean;
  /** The node used its ADC mapping (no MQ-137 R0 set); the value is still stored and shown as the reading. */
  ammoniaEstimated?: boolean;
  ammoniaWarning?: 'LOW' | 'MODERATE' | 'HIGH';
  ammoniaDiagnostic?: AmmoniaDiagnostic;
}

export type ParseResult =
  { ok: true; sample: BleSample } | { ok: false; reason: 'not_json' | 'not_object' | 'no_values' };

/** base64 → UTF-8 text without TextDecoder (not on every Hermes build). Throws on bad input. */
function decodeBase64(value: string): string {
  const binary = atob(value);
  return decodeURIComponent(Array.from(binary, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`).join(''));
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);

export function parseSample(value: string, encoding: 'base64' | 'text'): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(encoding === 'base64' ? decodeBase64(value) : value);
  } catch {
    return { ok: false, reason: 'not_json' };
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return { ok: false, reason: 'not_object' };

  const msg = data as Record<string, unknown>;
  if (!('t' in msg) && !('h' in msg) && !('nh3' in msg) && !('gas_ppm_est' in msg)) return { ok: false, reason: 'no_values' };
  // Presence matters: an explicitly invalid modern reading must not fall back
  // to an older estimate and appear valid.
  const legacyEstimate = !('nh3' in msg) && 'gas_ppm_est' in msg;
  return {
    ok: true,
    sample: {
      serial: typeof msg.id === 'string' ? msg.id : null,
      temperature: num(msg.t),
      humidity: num(msg.h),
      ammonia: num(legacyEstimate ? msg.gas_ppm_est : msg.nh3),
      ...(typeof msg.ldr === 'number' && Number.isInteger(msg.ldr) && msg.ldr >= 0 && msg.ldr <= 4095
        ? { lightRawAdc: msg.ldr } : {}),
      // Compact bit field keeps the full sensor packet within the 182-byte BLE payload.
      ...(typeof msg.io === 'number' && Number.isInteger(msg.io) && msg.io >= 0 && msg.io <= 31
        ? { isDark: !!(msg.io & 1), fanOn: !!(msg.io & 2), bulbOn: !!(msg.io & 4),
            fanManual: !!(msg.io & 8), bulbManual: !!(msg.io & 16) } : {}),
      ...(legacyEstimate ? { ammoniaEstimated: true }
        : typeof msg.nh3_est === 'boolean' ? { ammoniaEstimated: msg.nh3_est } : {}),
      ...(msg.gas_warning === 'LOW' || msg.gas_warning === 'MODERATE' || msg.gas_warning === 'HIGH'
        ? { ammoniaWarning: msg.gas_warning } : {}),
      ...(AMMONIA_DIAGNOSTICS.includes(msg.gas_warning as AmmoniaDiagnostic)
        ? { ammoniaDiagnostic: msg.gas_warning as AmmoniaDiagnostic } : {}),
      ...(typeof msg.nh3_raw === 'number' && Number.isInteger(msg.nh3_raw) && msg.nh3_raw >= 0 && msg.nh3_raw <= 4095
        ? { ammoniaRawAdc: msg.nh3_raw }
        : {}),
    },
  };
}

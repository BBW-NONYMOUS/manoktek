/**
 * The ONLY place that knows the ESP32's Bluetooth message format:
 *
 *   {"id":"MANOKTEK-ESP32-001","t":28.5,"h":65.2,"nh3":12.4}
 *
 * `id` is the optional serial key id; `t` °C, `h` %RH, `nh3` ppm. A missing,
 * null or non-number value is a read failure (NaN), as in the firmware.
 */
import type { RawSample } from '@/shared/risk';

export interface BleSample extends RawSample {
  serial: string | null;
}

export type ParseResult =
  | { ok: true; sample: BleSample }
  | { ok: false; reason: 'not_json' | 'not_object' | 'no_values' };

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
  if (!('t' in msg) && !('h' in msg) && !('nh3' in msg)) return { ok: false, reason: 'no_values' };
  return {
    ok: true,
    sample: {
      serial: typeof msg.id === 'string' ? msg.id : null,
      temperature: num(msg.t),
      humidity: num(msg.h),
      ammonia: num(msg.nh3),
    },
  };
}

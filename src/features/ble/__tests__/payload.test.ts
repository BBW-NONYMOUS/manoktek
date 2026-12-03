import { parseSample } from '../payload';

const JSON_MSG = '{"id":"MANOKTEK-ESP32-001","t":28.5,"h":65.2,"nh3":12.4}';
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

describe('parseSample', () => {
  it('preserves the calibration diagnostic and live raw signal without inventing ppm', () => {
    const result = parseSample('{"nh3":null,"nh3_raw":111,"gas_warning":"CAL REQUIRED"}', 'text');
    expect(result).toMatchObject({
      ok: true, sample: { ammoniaDiagnostic: 'CAL REQUIRED', ammoniaRawAdc: 111 },
    });
    if (result.ok) {
      expect(result.sample.ammonia).toBeNaN();
      expect(result.sample.ammoniaWarning).toBeUndefined();
    }
  });

  it('reads the exact reference sketch payload and labels its gas value as estimated', () => {
    const reference = '{"id":"MANOKTEK-ESP32-001","t":28.5,"h":65.2,"gas_ppm_est":25,"gas_warning":"HIGH"}';
    expect(parseSample(b64(reference), 'base64')).toEqual({
      ok: true,
      sample: {
        serial: 'MANOKTEK-ESP32-001', temperature: 28.5, humidity: 65.2,
        ammonia: 25, ammoniaEstimated: true, ammoniaWarning: 'HIGH',
      },
    });
  });

  it('accepts gas-only reference samples, including a valid zero estimate', () => {
    expect(parseSample('{"gas_ppm_est":0}', 'text')).toMatchObject({
      ok: true, sample: { ammonia: 0, ammoniaEstimated: true },
    });
  });

  it('does not substitute an estimate for an explicit modern sensor failure', () => {
    const result = parseSample('{"nh3":null,"gas_ppm_est":25}', 'text');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.sample.ammonia).toBeNaN();
      expect(result.sample.ammoniaEstimated).toBeUndefined();
    }
  });

  it('preserves the live ADC estimate and its uncalibrated/raw metadata', () => {
    const result = parseSample(b64('{"t":29,"h":65,"nh3":96.43,"nh3_est":true,"nh3_raw":205}'), 'base64');
    expect(result).toEqual({
      ok: true,
      sample: {
        serial: null,
        temperature: 29,
        humidity: 65,
        ammonia: 96.43,
        ammoniaEstimated: true,
        ammoniaRawAdc: 205,
      },
    });
  });

  it('reads a JSON sample', () => {
    expect(parseSample(JSON_MSG, 'text')).toEqual({
      ok: true,
      sample: { serial: 'MANOKTEK-ESP32-001', temperature: 28.5, humidity: 65.2, ammonia: 12.4 },
    });
  });

  it('reads the same sample from base64 (as ble-plx delivers it)', () => {
    expect(parseSample(b64(JSON_MSG), 'base64')).toEqual(parseSample(JSON_MSG, 'text'));
  });

  it('turns null, missing or non-number values into read failures', () => {
    const r = parseSample('{"t":null,"h":60,"nh3":"x"}', 'text');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.sample.serial).toBeNull();
    expect(r.sample.temperature).toBeNaN();
    expect(r.sample.humidity).toBe(60);
    expect(r.sample.ammonia).toBeNaN();
  });

  it('refuses a message without any value', () => {
    expect(parseSample('{}', 'text')).toEqual({ ok: false, reason: 'no_values' });
  });

  it('refuses JSON that is not an object', () => {
    expect(parseSample('[1,2]', 'text')).toEqual({ ok: false, reason: 'not_object' });
  });

  it('refuses text that is not JSON', () => {
    expect(parseSample('28.5,65', 'text')).toEqual({ ok: false, reason: 'not_json' });
  });

  it('refuses invalid base64', () => {
    expect(parseSample('%%%not-base64', 'base64')).toEqual({ ok: false, reason: 'not_json' });
  });
});

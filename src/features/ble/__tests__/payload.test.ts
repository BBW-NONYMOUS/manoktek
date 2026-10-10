import { parseSample } from '../payload';

const JSON_MSG = '{"id":"MANOKTEK-ESP32-001","t":28.5,"h":65.2,"nh3":12.4}';
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

describe('parseSample', () => {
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

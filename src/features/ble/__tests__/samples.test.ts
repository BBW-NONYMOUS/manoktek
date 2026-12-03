import { parseSample } from '../payload';
import { sensorSample } from '../samples';

it('fits all fields in one notification and preserves false/zero values', () => {
  const packet = JSON.stringify({ id: 'MANOKTEK-ESP32-001', t: -40.0, h: 100.0,
    nh3: 500, nh3_est: true, nh3_raw: 4095, gas_warning: 'CAL REQUIRED', ldr: 4095, io: 31 });
  expect(packet.length).toBeLessThanOrEqual(182);
  const parsed = parseSample('{"t":28,"h":60,"nh3":0,"nh3_est":false,"nh3_raw":0,"ldr":0,"io":0}', 'text');
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;
  expect(sensorSample(parsed.sample, 0)).toMatchObject({ ammonia_ppm: 0, ammonia_estimated: false,
    ammonia_raw_adc: 0, light_raw_adc: 0, is_dark: false, fan_on: false, bulb_on: false,
    fan_manual: false, bulb_manual: false });
});

it('older or invalid optional fields remain unknown, not fabricated as off or zero', () => {
  const parsed = parseSample('{"t":null,"h":1000,"nh3":null,"ldr":4096,"io":32}', 'text');
  if (!parsed.ok) throw new Error('parser rejected sensor failures');
  expect(sensorSample(parsed.sample, 0)).toMatchObject({ temperature: null, humidity: null,
    ammonia_ppm: null, ammonia_estimated: null, ammonia_warning: null, light_raw_adc: null, fan_on: null, bulb_on: null });
});

it("keeps the node's ammonia warning level or diagnostic with the sample", () => {
  const warning = (gas_warning: string) => {
    const parsed = parseSample(JSON.stringify({ t: 28, h: 60, nh3: 12, gas_warning }), 'text');
    if (!parsed.ok) throw new Error('parser rejected a valid packet');
    return sensorSample(parsed.sample, 0).ammonia_warning;
  };
  expect(warning('MODERATE')).toBe('MODERATE');
  expect(warning('CALIBRATING')).toBe('CALIBRATING');
  expect(warning('made up')).toBeNull();
});

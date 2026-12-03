import type { ReadingRecord } from '@/shared/risk';

import { createBleLink, type LinkDeps } from '../link';
import type { Pairing } from '../pairings';
import type { BleSession, FoundNode, Radio } from '../session';

const T0 = Date.parse('2026-10-10T06:00:00Z');
const PAIRING: Pairing = { deviceId: 'd1', peripheralId: 'AA:BB', serial: 'MANOKTEK-ESP32-001' };

const b64 = (s: string) => btoa(s);
const msg = (i: number, id = 'MANOKTEK-ESP32-001') =>
  b64(JSON.stringify({ id, t: 28 + (i % 5) / 10, h: 60 + (i % 7) / 10, nh3: 12 + (i % 3) / 10 }));

function fakeSession(over: Partial<BleSession> = {}) {
  const s = {
    available: true,
    radio: null as ((r: Radio) => void) | null,
    found: null as ((n: FoundNode) => void) | null,
    message: null as ((b: string) => void) | null,
    lost: null as (() => void) | null,
    scanStops: 0,
    connectCalls: [] as number[],
    connectFails: 0,
    disconnects: 0,
    session: null as unknown as BleSession,
  };
  s.session = {
    available: true,
    requestPermissions: async () => true,
    onRadio: (cb) => {
      s.radio = cb;
      return () => {
        s.radio = null;
      };
    },
    scan: (onFound) => {
      s.found = onFound;
      return () => {
        s.scanStops++;
      };
    },
    connect: async (_id, onMessage, onLost) => {
      s.connectCalls.push(Date.now());
      if (s.connectFails > 0) {
        s.connectFails--;
        throw new Error('not reachable');
      }
      s.message = onMessage;
      s.lost = onLost;
    },
    disconnect: async () => {
      s.disconnects++;
    },
    ...over,
  };
  return s;
}

function setup(over: Partial<BleSession> = {}, extra: Partial<LinkDeps> = {}) {
  const fake = fakeSession(over);
  const ingest = jest.fn<Promise<void>, [string, ReadingRecord[]]>(async () => undefined);
  const heartbeat = jest.fn<Promise<void>, [string]>(async () => undefined);
  const saveLocal = jest.fn(async (_p: Pairing, records: ReadingRecord[]) => records);
  const deps: LinkDeps = {
    session: fake.session,
    ingest,
    heartbeat,
    saveLocal,
    now: () => Date.now(),
    setTimeout: ((fn: () => void, ms: number) => setTimeout(fn, ms)) as typeof setTimeout,
    clearTimeout: ((id: ReturnType<typeof setTimeout>) => clearTimeout(id)) as typeof clearTimeout,
    setInterval: ((fn: () => void, ms: number) => setInterval(fn, ms)) as typeof setInterval,
    clearInterval: ((id: ReturnType<typeof setInterval>) => clearInterval(id)) as typeof clearInterval,
    ...extra,
  };
  const link = createBleLink(deps);
  return { fake, ingest, heartbeat, saveLocal, link };
}

describe('BleLink', () => {
  it('saves live samples immediately, once per ten-second slot, including light and relay states', async () => {
    const saveSample = jest.fn(async () => undefined);
    const { fake, link, ingest } = setup({}, { saveSample });
    await link.connect(PAIRING);
    const value = b64(JSON.stringify({ id: PAIRING.serial, t: 28, h: 60, nh3: 12, ldr: 2000, io: 7 }));
    fake.message!(value);
    fake.message!(value);
    await jest.advanceTimersByTimeAsync(0);
    expect(saveSample).toHaveBeenCalledTimes(1);
    expect(saveSample).toHaveBeenCalledWith(PAIRING, expect.objectContaining({
      temperature: 28, humidity: 60, ammonia_ppm: 12, light_raw_adc: 2000,
      is_dark: true, fan_on: true, bulb_on: true,
    }));
    expect(ingest).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(10_000);
    fake.message!(value);
    await jest.advanceTimersByTimeAsync(0);
    expect(saveSample).toHaveBeenCalledTimes(2);
  });

  it('retries a failed live sample with the original timestamp', async () => {
    const saveSample = jest.fn(async () => undefined).mockRejectedValueOnce(new Error('disk full'));
    const { fake, link } = setup({}, { saveSample });
    await link.connect(PAIRING);
    fake.message!(msg(0));
    await jest.advanceTimersByTimeAsync(0);
    expect(link.getSnapshot().uploadError).toBe('disk full');
    await jest.advanceTimersByTimeAsync(10_000);
    expect(saveSample.mock.calls[1]).toEqual(saveSample.mock.calls[0]);
    expect(link.getSnapshot().uploadError).toBeNull();
  });
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(T0);
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('records the reference sketch ammonia value as the reading', async () => {
    const { fake, link, ingest } = setup();
    await link.connect(PAIRING);
    for (let i = 0; i < 30; i++) {
      fake.message!(b64(JSON.stringify({
        id: PAIRING.serial, t: 28 + (i % 5) / 10, h: 60 + (i % 7) / 10,
        gas_ppm_est: 24 + (i % 3), gas_warning: 'HIGH',
      })));
      await jest.advanceTimersByTimeAsync(10_000);
    }
    expect(link.getSnapshot().lastSample).toMatchObject({ ammonia: 26, ammoniaWarning: 'HIGH' });
    expect(ingest.mock.calls[0][1][0]).toMatchObject({
      dht_status: 'valid', ammonia_ppm: 25, ammonia_valid_samples: 30, ammonia_status: 'valid',
    });
    await link.disconnect();
  });

  it('keeps a flat ammonia value while the raw sensor signal still moves', async () => {
    const { fake, link, ingest } = setup();
    await link.connect(PAIRING);
    for (let i = 0; i < 30; i++) {
      // Seen on the hardware: the 0–30 mapping sits at 30 while raw ADC is 239–241.
      fake.message!(b64(JSON.stringify({
        id: PAIRING.serial, t: 28 + (i % 5) / 10, h: 60 + (i % 7) / 10,
        nh3: 30, nh3_est: true, nh3_raw: 239 + (i % 3),
      })));
      await jest.advanceTimersByTimeAsync(10_000);
    }
    expect(ingest.mock.calls[0][1][0]).toMatchObject({
      ammonia_ppm: 30, ammonia_valid_samples: 30, ammonia_status: 'valid',
    });
    await link.disconnect();
  });

  it.each([null, 'd1'])(
    'saves the node ammonia value with every record (node %s)',
    async (deviceId) => {
      const { fake, link, saveLocal, ingest } = setup();
      await link.connect({ ...PAIRING, deviceId });
      for (let i = 0; i < 30; i++) {
        fake.message!(
          b64(
            JSON.stringify({
              id: PAIRING.serial,
              t: 28 + (i % 5) / 10,
              h: 60 + (i % 7) / 10,
              nh3: 90 + i / 10,
              nh3_est: true,
              nh3_raw: 196 + i,
            }),
          ),
        );
        await jest.advanceTimersByTimeAsync(10_000);
      }
      const latest = link.getSnapshot().lastSample;
      expect(latest).toMatchObject({ ammonia: 92.9, ammoniaEstimated: true, ammoniaRawAdc: 225 });
      expect(link.getSnapshot().recentSamples).toHaveLength(30);
      const record = deviceId ? ingest.mock.calls[0][1][0] : saveLocal.mock.calls[0][1][0];
      expect(record).toMatchObject({
        dht_status: 'valid',
        ammonia_ppm: 91.45,
        ammonia_valid_samples: 30,
        ammonia_status: 'valid',
      });
      await link.disconnect();
    },
  );

  it('saves direct readings locally without sending cloud heartbeats or uploads', async () => {
    const { fake, link, saveLocal, ingest, heartbeat } = setup();
    await link.connect({ ...PAIRING, deviceId: null });
    for (let i = 0; i < 30; i++) {
      fake.message!(msg(i));
      await jest.advanceTimersByTimeAsync(10_000);
    }
    expect(saveLocal).toHaveBeenCalledTimes(1);
    expect(ingest).not.toHaveBeenCalled();
    expect(heartbeat).not.toHaveBeenCalled();
    expect(link.getSnapshot().localRecords).toHaveLength(1);
    expect(link.getSnapshot().recentSamples).toHaveLength(30);
  });

  it('does not mix live data when switching between two unregistered sensors', async () => {
    const { fake, link } = setup();
    await link.connect({ ...PAIRING, deviceId: null });
    fake.message!(msg(0));
    await link.connect({ ...PAIRING, deviceId: null, peripheralId: 'CC:DD' });
    expect(link.getSnapshot().lastSample).toBeNull();
    expect(link.getSnapshot().recentSamples).toEqual([]);
    expect(link.getSnapshot().windowCount).toBe(0);
  });

  it('scan lists nodes and stops after 15 s', async () => {
    const { fake, link } = setup();
    await link.startScan();
    expect(link.getSnapshot().state).toBe('scanning');
    fake.found!({ peripheralId: 'AA', name: 'MANOKTEK_ESP32', rssi: -50 });
    fake.found!({ peripheralId: 'BB', name: 'MANOKTEK_ESP32', rssi: -70 });
    fake.found!({ peripheralId: 'AA', name: 'MANOKTEK_ESP32', rssi: -45 });
    await jest.advanceTimersByTimeAsync(15_000);
    expect(link.getSnapshot().state).toBe('idle');
    expect(link.getSnapshot().found.map((n) => [n.peripheralId, n.rssi])).toEqual([
      ['AA', -45],
      ['BB', -70],
    ]);
    expect(fake.scanStops).toBe(1);
  });

  it('does not scan while the phone’s Bluetooth is off', async () => {
    const scan = jest.fn(() => () => undefined);
    const { fake, link } = setup({ scan });
    fake.radio!('off');
    await link.startScan();
    expect(link.getSnapshot().state).toBe('bluetooth_off');
    expect(scan).not.toHaveBeenCalled();
  });

  it('a scan error the user can fix (Location off) stops the scan and says why', async () => {
    let fail: ((p: 'location_off') => void) | undefined;
    let stops = 0;
    const { link } = setup({
      scan: (_onFound, onError) => {
        fail = onError;
        return () => {
          stops++;
        };
      },
    });
    await link.startScan();
    fail!('location_off');
    expect(link.getSnapshot().state).toBe('location_off');
    expect(stops).toBe(1);
  });

  it('permission refused sets permission_denied', async () => {
    const { link } = setup({ requestPermissions: async () => false });
    await link.startScan();
    expect(link.getSnapshot().state).toBe('permission_denied');
  });

  it('is unavailable when the platform has no Bluetooth', () => {
    const { link } = setup({ available: false });
    expect(link.getSnapshot().state).toBe('unavailable');
  });

  it('bluetooth turned off is reported', () => {
    const { fake, link } = setup();
    fake.radio!('off');
    expect(link.getSnapshot().state).toBe('bluetooth_off');
    fake.radio!('on');
    expect(link.getSnapshot().state).toBe('idle');
  });

  it('a closed window is sent to ingest once', async () => {
    const { fake, ingest, link } = setup();
    await link.connect(PAIRING);
    expect(link.getSnapshot().state).toBe('connected');
    await jest.advanceTimersByTimeAsync(5_000);
    for (let i = 0; i < 30; i++) {
      fake.message!(msg(i));
      await jest.advanceTimersByTimeAsync(i < 29 ? 10_000 : 0);
    }
    expect(link.getSnapshot().windowCount).toBe(30);
    expect(link.getSnapshot().lastSample?.temperature).toBeCloseTo(28.4);
    await jest.advanceTimersByTimeAsync(20_000);
    expect(ingest).toHaveBeenCalledTimes(1);
    const [deviceId, records] = ingest.mock.calls[0];
    expect(deviceId).toBe('d1');
    expect(records).toHaveLength(1);
    expect(records[0].recorded_at).toBe('2026-10-10T06:05:00.000Z');
    expect(records[0].dht_status).toBe('valid');
    expect(link.getSnapshot().windowCount).toBe(0);
  });

  it('ignores samples whose serial differs', async () => {
    const { fake, link } = setup();
    await link.connect(PAIRING);
    fake.message!(msg(0, 'MANOKTEK-ESP32-002'));
    expect(link.getSnapshot().wrongNode).toBe(1);
    expect(link.getSnapshot().windowCount).toBe(0);
  });

  it('bad messages are counted, not fatal', async () => {
    const { fake, link } = setup();
    await link.connect(PAIRING);
    fake.message!(b64('not json'));
    fake.message!(msg(1));
    expect(link.getSnapshot().badMessages).toBe(1);
    expect(link.getSnapshot().windowCount).toBe(1);
    expect(link.getSnapshot().state).toBe('connected');
  });

  it('reconnects with backoff after the link is lost', async () => {
    const { fake, link } = setup();
    await link.connect(PAIRING);
    fake.connectFails = 10;
    fake.lost!();
    expect(link.getSnapshot().state).toBe('reconnecting');
    const lostAt = Date.now();
    await jest.advanceTimersByTimeAsync(2_000);
    expect(fake.connectCalls.at(-1)! - lostAt).toBe(2_000);
    await jest.advanceTimersByTimeAsync(4_000);
    expect(fake.connectCalls.at(-1)! - lostAt).toBe(6_000);
    await jest.advanceTimersByTimeAsync(8_000 + 16_000 + 30_000);
    const calls = fake.connectCalls.slice(1).map((t) => t - lostAt);
    expect(calls).toEqual([2_000, 6_000, 14_000, 30_000, 60_000]);
    fake.connectFails = 0;
    await jest.advanceTimersByTimeAsync(30_000);
    expect(link.getSnapshot().state).toBe('connected');
  });

  it('flush timer closes a window while disconnected', async () => {
    const { fake, ingest, link } = setup();
    await link.connect(PAIRING);
    for (let i = 0; i < 10; i++) {
      fake.message!(msg(i));
      await jest.advanceTimersByTimeAsync(10_000);
    }
    fake.connectFails = 100;
    fake.lost!();
    await jest.advanceTimersByTimeAsync(5 * 60_000);
    expect(ingest).toHaveBeenCalledTimes(1);
    expect(ingest.mock.calls[0][1][0].dht_status).toBe('incomplete');
  });

  it('user disconnect does not reconnect', async () => {
    const { fake, link } = setup();
    await link.connect(PAIRING);
    await link.disconnect();
    expect(fake.disconnects).toBe(1);
    expect(link.getSnapshot().state).toBe('idle');
    fake.lost!();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(fake.connectCalls).toHaveLength(1);
  });

  it('retries the same failed window without needing another sensor sample', async () => {
    const { fake, ingest, link } = setup();
    ingest.mockRejectedValueOnce(new Error('disk full'));
    await link.connect(PAIRING);
    fake.message!(msg(0));
    await jest.advanceTimersByTimeAsync(5 * 60_000);
    expect(link.getSnapshot().uploadError).toBe('disk full');
    const failed = ingest.mock.calls[0];
    await jest.advanceTimersByTimeAsync(10_000);
    expect(ingest).toHaveBeenCalledTimes(2);
    expect(ingest.mock.calls[1]).toEqual(failed);
    expect(link.getSnapshot().uploadError).toBeNull();
  });

  it('retries a failed direct save to the original sensor after switching nodes', async () => {
    const { fake, saveLocal, link } = setup();
    saveLocal.mockRejectedValueOnce(new Error('disk full'));
    const direct = { ...PAIRING, deviceId: null, ownerId: 'u1' };
    await link.connect(direct);
    fake.message!(msg(0));
    await jest.advanceTimersByTimeAsync(5 * 60_000);
    await link.connect({ ...direct, peripheralId: 'CC:DD' });
    await jest.advanceTimersByTimeAsync(10_000);
    expect(saveLocal).toHaveBeenCalledTimes(2);
    expect(saveLocal.mock.calls[1]).toEqual(saveLocal.mock.calls[0]);
    expect(link.getSnapshot().localRecords).toEqual([]);
  });

  it('does not retry failed saves under another signed-in account', async () => {
    const { fake, ingest, link } = setup();
    ingest.mockRejectedValue(new Error('disk full'));
    await link.connect(PAIRING);
    fake.message!(msg(0));
    await jest.advanceTimersByTimeAsync(5 * 60_000);
    await link.reset();
    await jest.advanceTimersByTimeAsync(30_000);
    expect(ingest).toHaveBeenCalledTimes(1);
    expect(link.getSnapshot().uploadError).toBeNull();
  });

  it('sends a heartbeat every 60 s while connected, not while reconnecting', async () => {
    const { fake, heartbeat, link } = setup();
    await link.connect(PAIRING);
    expect(heartbeat).toHaveBeenCalledWith('d1');
    await jest.advanceTimersByTimeAsync(60_000);
    expect(heartbeat).toHaveBeenCalledTimes(2);
    fake.connectFails = 100;
    fake.lost!();
    await jest.advanceTimersByTimeAsync(180_000);
    expect(heartbeat).toHaveBeenCalledTimes(2);
  });

  it('Bluetooth turned off while connected waits for the radio instead of retrying', async () => {
    const { fake, link } = setup();
    await link.connect(PAIRING);
    fake.radio!('off');
    fake.lost!();
    expect(link.getSnapshot().state).toBe('bluetooth_off');
    await jest.advanceTimersByTimeAsync(120_000);
    expect(fake.connectCalls).toHaveLength(1);
    fake.radio!('on');
    await jest.advanceTimersByTimeAsync(0);
    expect(fake.connectCalls).toHaveLength(2);
    expect(link.getSnapshot().state).toBe('connected');
  });

  it('two connect attempts at once connect only once', async () => {
    let release: () => void = () => undefined;
    const { fake, link } = setup();
    const slow = fake.session.connect;
    fake.session.connect = async (...a) => {
      await new Promise<void>((r) => (release = r));
      return slow(...a);
    };
    const first = link.connect(PAIRING);
    const second = link.connect(PAIRING);
    await jest.advanceTimersByTimeAsync(0);
    release();
    await Promise.all([first, second]);
    expect(fake.connectCalls).toHaveLength(1);
    expect(link.getSnapshot().state).toBe('connected');
  });

  it('a node assigned while a connect attempt is running still ends up connected', async () => {
    let release: () => void = () => undefined;
    const { fake, heartbeat, link } = setup();
    const slow = fake.session.connect;
    fake.session.connect = async (...a) => {
      await new Promise<void>((r) => (release = r));
      return slow(...a);
    };
    const first = link.connect({ ...PAIRING, deviceId: null });
    await jest.advanceTimersByTimeAsync(0);
    const second = link.connect({ ...PAIRING });
    await jest.advanceTimersByTimeAsync(0);
    release();
    await jest.advanceTimersByTimeAsync(0);
    release();
    await Promise.all([first, second]);
    expect(link.getSnapshot().state).toBe('connected');
    expect(heartbeat).toHaveBeenCalledWith('d1');
  });

  it('messages after the user disconnects are ignored', async () => {
    const { fake, link } = setup();
    await link.connect(PAIRING);
    await link.disconnect();
    fake.message!(msg(0));
    expect(link.getSnapshot().windowCount).toBe(0);
  });

  it('reset (sign-out) disconnects and drops the open window', async () => {
    const { fake, ingest, link } = setup();
    await link.connect(PAIRING);
    fake.message!(msg(0));
    await link.reset();
    expect(fake.disconnects).toBe(1);
    expect(link.getSnapshot()).toMatchObject({ state: 'idle', windowCount: 0, lastSample: null });
    await jest.advanceTimersByTimeAsync(10 * 60_000);
    expect(ingest).not.toHaveBeenCalled();
  });
});

import AsyncStorage from '@react-native-async-storage/async-storage';

import type { Pairing } from './pairings';
import type { SensorSample } from './samples';

const operations = new Map<string, Promise<unknown>>();
function prefix(p: Pairing) {
  if (!p.ownerId) throw new Error('Sign in before saving sensor samples.');
  return `manoktek.ble-samples.${p.ownerId}.${encodeURIComponent(p.peripheralId)}.`;
}

function locked<T>(p: Pairing, work: (key: string) => Promise<T>): Promise<T> {
  const key = prefix(p);
  const next = (operations.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => work(key));
  operations.set(key, next);
  void next.finally(() => {
    if (operations.get(key) === next) operations.delete(key);
  }).catch(() => undefined);
  return next;
}

async function read(key: string): Promise<SensorSample[]> {
  const value = await AsyncStorage.getItem(key);
  if (!value) return [];
  const samples: unknown = JSON.parse(value);
  if (!Array.isArray(samples)) throw new Error('Saved sensor samples could not be read.');
  return samples as SensorSample[];
}

/** Hourly chunks stay small (~360 samples) and retain unsynced direct-mode data. */
export function saveLocalSample(p: Pairing, sample: SensorSample): Promise<void> {
  return locked(p, async (key) => {
    key += sample.recorded_at.slice(0, 13);
    const samples = new Map((await read(key)).map((s) => [s.recorded_at, s]));
    samples.set(sample.recorded_at, sample);
    await AsyncStorage.setItem(key, JSON.stringify([...samples.values()]));
  });
}

/** Clear each chunk only after every sample has been durably queued for upload. */
export function transferLocalSamples(p: Pairing, ingest: (samples: SensorSample[]) => Promise<void>): Promise<void> {
  return locked(p, async (prefix) => {
    const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(prefix)).sort();
    for (const key of keys) {
      const samples = await read(key);
      for (let i = 0; i < samples.length; i += 288) await ingest(samples.slice(i, i + 288));
      await AsyncStorage.removeItem(key);
    }
  });
}

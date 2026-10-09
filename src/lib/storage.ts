import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * Tiny async key-value store.
 *
 * Native: expo-secure-store (Android Keystore). SecureStore values are limited
 * to ~2 KB, and a Supabase session (JWT + refresh token + user) is larger, so
 * values are split into chunks under `<key>.0`, `<key>.1`, … with a chunk count
 * stored at `<key>`.
 * Web: localStorage (development only — the product targets Android).
 */

const CHUNK = 1800;
const safeKey = (key: string) => key.replace(/[^A-Za-z0-9._-]/g, '_');

const web = {
  async getItem(key: string) {
    try {
      return globalThis.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  },
  async setItem(key: string, value: string) {
    try {
      globalThis.localStorage?.setItem(key, value);
    } catch {
      /* storage unavailable (private mode) — session simply won't persist */
    }
  },
  async removeItem(key: string) {
    try {
      globalThis.localStorage?.removeItem(key);
    } catch {
      /* ignore */
    }
  },
};

const native = {
  async getItem(key: string): Promise<string | null> {
    const k = safeKey(key);
    const count = await SecureStore.getItemAsync(k);
    if (count === null) return null;
    const n = Number(count);
    if (!Number.isInteger(n) || n < 0) return null;
    const parts = await Promise.all(Array.from({ length: n }, (_, i) => SecureStore.getItemAsync(`${k}.${i}`)));
    if (parts.some((p) => p === null)) return null;
    return parts.join('');
  },
  async setItem(key: string, value: string): Promise<void> {
    const k = safeKey(key);
    const old = Number((await SecureStore.getItemAsync(k)) ?? 0);
    const chunks = value.match(new RegExp(`[\\s\\S]{1,${CHUNK}}`, 'g')) ?? [''];
    await Promise.all(chunks.map((c, i) => SecureStore.setItemAsync(`${k}.${i}`, c)));
    await SecureStore.setItemAsync(k, String(chunks.length));
    for (let i = chunks.length; i < old; i++) await SecureStore.deleteItemAsync(`${k}.${i}`);
  },
  async removeItem(key: string): Promise<void> {
    const k = safeKey(key);
    const n = Number((await SecureStore.getItemAsync(k)) ?? 0);
    await Promise.all(Array.from({ length: n }, (_, i) => SecureStore.deleteItemAsync(`${k}.${i}`)));
    await SecureStore.deleteItemAsync(k);
  },
};

export const secureStorage = Platform.OS === 'web' ? web : native;

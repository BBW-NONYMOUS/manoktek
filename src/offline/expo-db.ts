import type { LocalDb } from './db';

// Web: expo-sqlite's web build is alpha, so the web app stays online-only and
// never opens a local database (see src/data/index.ts).
export function openLocalDb(): Promise<LocalDb> {
  return Promise.reject(new Error('Offline storage is not available on the web'));
}

export const offlineSupported = false;

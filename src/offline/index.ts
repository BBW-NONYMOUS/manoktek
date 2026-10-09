import { onlineManager } from '@tanstack/react-query';

import { SyncEngine } from './engine';
import { offlineSupported, openLocalDb } from './expo-db';
import { fetchPage, send } from './remote';

export { offlineSupported };
export { useSyncStatus } from './status';
export type { OutboxRow } from './outbox';

/** The app's sync engine (started on sign-in on Android/iOS; unused on web). */
export const syncEngine = new SyncEngine({
  openDb: openLocalDb,
  fetchPage,
  send,
  isOnline: () => onlineManager.isOnline(),
});

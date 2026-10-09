import { create } from 'zustand';

export interface SyncStatus {
  /** Changes waiting to be sent */
  pending: number;
  /** Changes refused or in conflict, waiting for the user (Sync issues screen) */
  issues: number;
  /** Last successful download from the server (ISO) */
  lastSyncAt: string | null;
  syncing: boolean;
}

/** Offline-sync state for banners ("3 changes waiting to sync"). */
export const useSyncStatus = create<SyncStatus>(() => ({
  pending: 0,
  issues: 0,
  lastSyncAt: null,
  syncing: false,
}));

import { offlineSupported } from '@/offline';

import type { ManokApi } from './api';
import { offlineApi } from './offline-api';
import { supabaseApi } from './supabase-api';

/**
 * Android/iOS: offline-first (local SQLite copy, changes queued and synced).
 * Web: straight to Supabase.
 */
export const api: ManokApi = offlineSupported ? offlineApi : supabaseApi;

export { ApiError } from './api';
export type { ManokApi } from './api';
export * from './types';

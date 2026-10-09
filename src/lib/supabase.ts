import 'react-native-url-polyfill/auto';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';

import { ApiError } from '@/data/api';

import type { Database } from './database.types';
import { env, hasBackend } from './env';
import { secureStorage } from './storage';

export type TypedSupabaseClient = SupabaseClient<Database>;

/**
 * Typed Supabase client (null when not configured). Sessions persist in SecureStore.
 */
export const supabase: TypedSupabaseClient | null = hasBackend
  ? createClient<Database>(env.supabaseUrl, env.supabaseAnonKey, {
      auth: {
        storage: secureStorage,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
      },
      realtime: { params: { eventsPerSecond: 10 } },
    })
  : null;

// Only refresh tokens while the app is in the foreground (saves battery/data).
if (supabase && Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}

export function requireSupabase(): TypedSupabaseClient {
  if (!supabase)
    throw new ApiError('The server is not configured. Please contact your administrator.', 'configuration');
  return supabase;
}

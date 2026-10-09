import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';

const url = Deno.env.get('SUPABASE_URL')!;
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;

/**
 * Service-role client. Bypasses RLS — only ever used inside Edge Functions,
 * after the caller (device key or admin JWT) has been verified.
 */
export function serviceClient(): SupabaseClient {
  return createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Client acting as the calling user (RLS applies). */
export function userClient(authHeader: string): SupabaseClient {
  return createClient(url, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

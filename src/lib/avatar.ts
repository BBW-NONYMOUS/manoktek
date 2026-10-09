import { supabase } from './supabase';

/** Public Storage bucket for profile photos (see migration 20261009000002). */
export const AVATAR_BUCKET = 'avatars';

/**
 * Public URL for a profile's photo. Built from the stored path without a
 * network call, so it also works from the offline copy of the profile.
 */
export function avatarUrl(path: string | null | undefined): string | null {
  if (!path || !supabase) return null;
  return supabase.storage.from(AVATAR_BUCKET).getPublicUrl(path).data.publicUrl;
}

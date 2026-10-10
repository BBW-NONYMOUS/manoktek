/** Sorting server errors: worth retrying later, or refused for good. */
import type { OutboxRow } from './outbox';

export interface ErrorLike {
  message?: string;
  code?: string;
}

/** Thrown by fetchPage; `retryable` = a connection/server problem, not a refusal. */
export class RemoteError extends Error {
  constructor(
    message: string,
    public readonly code: string | null,
    public readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'RemoteError';
  }
}

const NETWORK = /Failed to fetch|Network request failed|NetworkError|fetch failed|timed? ?out|aborted|Load failed/i;

/** Connection problems, server errors and expired sessions are worth retrying. */
export function isRetryable(error: ErrorLike, status: number | undefined): boolean {
  if (!status || status >= 500 || status === 408 || status === 429 || status === 401) return true;
  if (error.code === 'PGRST301' || error.code === 'PGRST303') return true; // JWT expired
  return NETWORK.test(error.message ?? '');
}

/** Plain-language message for a refused change. */
export function friendlyMessage(error: ErrorLike, kind: OutboxRow['kind']): string {
  if (error.code === '42501') return 'You do not have permission to do this.';
  if (error.code === '23505' && kind === 'save_device')
    return 'That device name, serial key id, or position in this house is already used.';
  if (error.code === '23505' && kind === 'save_house') return 'A poultry house with these details already exists.';
  if (error.code === '23503') return 'Something this change depends on no longer exists.';
  return error.message || 'The server refused this change.';
}

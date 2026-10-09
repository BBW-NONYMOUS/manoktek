import type { CommandFeedback } from '@/components/ActuatorToggle';
import type { ActuatorCommand, ActuatorType } from '@/data/types';

/** How long a finished command's result stays visible on the card. */
const RESULT_VISIBLE_MS = 60_000;

/** pending → executed / failed / expired, for the newest command of one actuator. */
export function feedbackFor(
  commands: ActuatorCommand[],
  actuator: ActuatorType,
  now = Date.now(),
): CommandFeedback | null {
  const latest = commands
    .filter((c) => c.actuator_type === actuator)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  if (!latest) return null;

  // Negative id = queued on this phone while offline, not on the server yet.
  if (latest.id < 0 && latest.status === 'pending') {
    return Date.parse(latest.expires_at) < now ? { status: 'expired' } : { status: 'queued', until: latest.expires_at };
  }

  if (latest.status === 'pending') {
    // The server expires it within a minute; show it as expired as soon as it is overdue.
    return Date.parse(latest.expires_at) < now ? { status: 'expired' } : { status: 'pending' };
  }
  const settledAt = Date.parse(latest.executed_at ?? latest.expires_at);
  if (now - settledAt > RESULT_VISIBLE_MS) return null;
  switch (latest.status) {
    case 'executed':
      return { status: 'executed' };
    case 'failed':
      return { status: 'failed', reason: latest.error_message ?? '' };
    default:
      return { status: 'expired' };
  }
}

/** When a manual override is active, until when (ISO) — automatic control resumes afterwards. */
export function overrideUntil(commands: ActuatorCommand[], actuator: ActuatorType, now = Date.now()): string | null {
  const active = commands.find(
    (c) =>
      c.actuator_type === actuator && c.status === 'executed' && c.override_until && Date.parse(c.override_until) > now,
  );
  return active?.override_until ?? null;
}

export function hasPending(commands: ActuatorCommand[] | undefined): boolean {
  return (commands ?? []).some((c) => c.status === 'pending');
}

import type { EventLogItem } from '@/data';
import { dayKey, formatDayLabel } from '@/lib/format';

export type EventListItem =
  { kind: 'header'; key: string; label: string } | { kind: 'event'; key: string; item: EventLogItem };

export function groupEventsByDay(items: EventLogItem[], now = Date.now()): EventListItem[] {
  const out: EventListItem[] = [];
  let current = '';
  for (const it of items) {
    const key = dayKey(it.at);
    if (key !== current) {
      current = key;
      out.push({ kind: 'header', key: `h-${key}`, label: formatDayLabel(it.at, now) });
    }
    out.push({ kind: 'event', key: it.id, item: it });
  }
  return out;
}

export const RANGE_MS = { day: 86_400_000, week: 7 * 86_400_000, month: 30 * 86_400_000 } as const;
export type EventRange = keyof typeof RANGE_MS;

import type { DeviceHealth } from '@/components/StatusChip';
import type { NodeLocation } from '@/data/types';
import { t } from '@/i18n';

import type { NodeView } from './model';

/** "Rear section" */
export function sectionName(location: NodeLocation | null | undefined): string {
  if (!location) return t('common.dash');
  return t('dashboard.section', { name: t(`location.${location}`) });
}

const HEALTH_ORDER: DeviceHealth[] = ['offline', 'fault', 'syncFailed', 'syncing', 'online'];

/** For the whole house, show the most serious device condition. */
export function worstHealth(views: NodeView[]): DeviceHealth {
  for (const h of HEALTH_ORDER) if (views.some((v) => v.health === h)) return h;
  return 'online';
}

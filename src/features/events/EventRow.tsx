import { StyleSheet, View } from 'react-native';

import { ACTUATOR_ICON, EVENT_ICON, Icon, RISK_ICON, Text, type IconName } from '@/components';
import type { EventLogItem } from '@/data';
import { useT } from '@/i18n';
import { formatDateTime, formatTime } from '@/lib/format';
import { makeStyles, useTheme } from '@/theme';

interface EventRowProps {
  item: EventLogItem;
  /** "Rear section · MT-GH-REAR" */
  where?: string;
}

/** One line in the Event log / System history. */
export function EventRow({ item, where }: EventRowProps) {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();

  let icon: IconName;
  let tone: { fg: string; bg: string };
  let title: string;
  let detail: string | null = null;

  switch (item.kind) {
    case 'alert': {
      const a = item.alert;
      icon = RISK_ICON[a.risk_level];
      tone = colors.risk[a.risk_level];
      title = `${a.parameter && a.alert_type === 'health' ? t(`param.${a.parameter}`) : t(`alerts.type.${a.alert_type}`)} — ${t(`risk.badge.${a.risk_level}`)}`;
      detail = a.message;
      break;
    }
    case 'actuator': {
      const l = item.log;
      icon = ACTUATOR_ICON[l.actuator_type];
      tone = l.action === 'on' ? colors.status.online : colors.status.offline;
      title = `${t('events.actuator', { name: t(`controls.${l.actuator_type}`), state: t(`controls.${l.action}`) })} ${t(`events.by.${l.trigger_source}`)}`;
      detail = l.reason;
      break;
    }
    default: {
      const e = item.event;
      icon = EVENT_ICON[e.event_type];
      tone =
        e.event_type === 'disconnected' || e.event_type === 'sensor_fault' || e.event_type === 'sync_failed'
          ? colors.status.fault
          : e.event_type === 'data_gap'
            ? colors.risk.moderate
            : colors.status.syncing;
      title = t(`events.type.${e.event_type}`);
      const span = e.ended_at
        ? t('events.gapDuration', { from: formatDateTime(e.started_at), to: formatTime(e.ended_at) })
        : null;
      detail = [e.details, span].filter(Boolean).join(' · ') || null;
    }
  }

  return (
    <View
      style={styles.row}
      accessible
      accessibilityLabel={[title, detail, where, formatDateTime(item.at)].filter(Boolean).join('. ')}
    >
      <View style={[styles.icon, { backgroundColor: tone.bg }]}>
        <Icon name={icon} size={20} color={tone.fg} />
      </View>
      <View style={styles.text}>
        <View style={styles.titleRow}>
          <Text variant="bodyStrong" style={styles.flex}>
            {title}
          </Text>
          <Text variant="caption" color="textMuted">
            {formatTime(item.at)}
          </Text>
        </View>
        {detail ? <Text color="textMuted">{detail}</Text> : null}
        {where ? (
          <Text variant="caption" color="textMuted">
            {where}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      gap: t.spacing.md,
      paddingHorizontal: t.spacing.lg,
      paddingVertical: t.spacing.md,
      backgroundColor: t.colors.surface,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: t.colors.border,
    },
    icon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
    text: { flex: 1, gap: 2 },
    titleRow: { flexDirection: 'row', gap: t.spacing.sm, alignItems: 'flex-start' },
    flex: { flex: 1 },
  }),
);

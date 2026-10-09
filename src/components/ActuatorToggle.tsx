import { StyleSheet, View } from 'react-native';

import type { ActuatorAction, ActuatorType } from '@/data/types';
import { useT } from '@/i18n';
import { formatTime } from '@/lib/format';
import { makeStyles, useTheme } from '@/theme';

import { Icon } from './Icon';
import { PillSwitch } from './PillSwitch';
import { Text } from './Text';

export type CommandFeedback =
  /** Made while the phone was offline; sent when the internet returns, cancelled at `until` */
  | { status: 'queued'; until: string }
  | { status: 'pending' }
  | { status: 'executed' }
  | { status: 'failed'; reason: string }
  | { status: 'expired' };

interface ActuatorToggleProps {
  type: ActuatorType;
  /** Row label; defaults to the full actuator name ("Exhaust fan") */
  label?: string;
  state: ActuatorAction | null;
  /** e.g. "Automatic · 2:30 PM" */
  sourceText: string;
  /** e.g. "Manual until 3:00 PM, then automatic" */
  overrideText?: string;
  feedback?: CommandFeedback | null;
  /** When set, the toggle is disabled and this explanation is shown. */
  disabledReason?: string;
  onRequestChange: (next: ActuatorAction) => void;
}

/**
 * One actuator as a Figma Settings › Controls row: big label, the
 * two-segment switch, and a small line saying how/when it was set, plus
 * pending / done / failed feedback. The parent confirms before sending.
 */
export function ActuatorToggle({
  type,
  label,
  state,
  sourceText,
  overrideText,
  feedback,
  disabledReason,
  onRequestChange,
}: ActuatorToggleProps) {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const isOn = state === 'on';
  const pending = feedback?.status === 'pending' || feedback?.status === 'queued';
  const name = label ?? t(`controls.${type}`);
  const next: ActuatorAction = isOn ? 'off' : 'on';
  const detail = [
    state ? t(`controls.${state}`) : null,
    sourceText,
    type === 'led_light' ? t('controls.manualOnly') : overrideText,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <View style={styles.flex}>
          <Text variant="row">{name}</Text>
          <Text variant="caption" color="textMuted">
            {detail}
          </Text>
        </View>
        <PillSwitch
          value={isOn}
          onChange={() => onRequestChange(next)}
          accessibilityLabel={name}
          accessibilityHint={
            disabledReason ??
            t('controls.a11yToggle', { name, state: t(`controls.${state ?? 'off'}`), next: t(`controls.${next}`) })
          }
          disabled={!!disabledReason || pending}
          busy={pending}
        />
      </View>
      {feedback ? <Feedback feedback={feedback} /> : null}
      {disabledReason ? (
        <View style={styles.notice}>
          <Icon name="wifi-off" size={18} color={colors.textMuted} />
          <Text variant="caption" color="textMuted" style={styles.flex}>
            {disabledReason}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function Feedback({ feedback }: { feedback: CommandFeedback }) {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const map = {
    queued: {
      icon: 'cloud-upload-outline',
      tone: colors.status.syncing,
      text: t('controls.queued', { time: feedback.status === 'queued' ? formatTime(feedback.until) : '' }),
    },
    pending: { icon: 'progress-clock', tone: colors.status.syncing, text: t('controls.pending') },
    executed: { icon: 'check-circle', tone: colors.status.online, text: t('controls.executed') },
    failed: {
      icon: 'close-circle',
      tone: colors.status.fault,
      text: t('controls.failed', { reason: feedback.status === 'failed' ? feedback.reason : '' }),
    },
    expired: { icon: 'timer-sand-empty', tone: colors.status.fault, text: t('controls.expired') },
  } as const;
  const f = map[feedback.status];
  return (
    <View style={[styles.feedback, { backgroundColor: f.tone.bg }]} accessibilityLiveRegion="polite" accessible>
      <Icon name={f.icon} size={18} color={f.tone.fg} />
      <Text variant="label" color={f.tone.fg} style={styles.flex}>
        {f.text}
      </Text>
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    wrap: { gap: t.spacing.xs },
    row: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.md, minHeight: t.touchTarget },
    flex: { flex: 1 },
    feedback: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: t.spacing.sm,
      padding: t.spacing.sm,
      borderRadius: t.radius.md,
    },
    notice: { flexDirection: 'row', alignItems: 'flex-start', gap: t.spacing.sm },
  }),
);

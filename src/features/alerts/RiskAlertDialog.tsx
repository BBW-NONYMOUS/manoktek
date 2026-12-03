import { useEffect } from 'react';
import { AccessibilityInfo, Modal, ScrollView, StyleSheet, View } from 'react-native';

import { Button, Icon, RISK_ICON, Text } from '@/components';
import { sectionName } from '@/features/dashboard/labels';
import { useT } from '@/i18n';
import { formatDateTime, formatLimit, formatSafeRange, formatValue } from '@/lib/format';
import type { RiskLevel, ThresholdBand } from '@/shared/risk';
import { makeStyles, useTheme } from '@/theme';

import { adviceForEvent, type RiskEvent } from './risk-events';

/** The node's latest fresh reading for the alert's parameter (null: none yet). */
export interface CurrentReading {
  level: RiskLevel;
  value: number | null;
  belowDetection: boolean;
}

interface RiskAlertDialogProps {
  event: RiskEvent;
  thresholds: readonly ThresholdBand[];
  current: CurrentReading | null;
  /** Other pop-ups queued behind this one. */
  waiting: number;
  /** Minutes until "Remind me later" brings a High condition back. */
  remindMinutes: number;
  onUnderstand: () => void;
  /** Absent for a live reading that has no saved alert yet. */
  onDetails?: () => void;
  onLater: () => void;
}

/**
 * The risk pop-up: what happened, how serious it is, the reading and the limit
 * it crossed, whether it is still going on, and what to do — in large text,
 * with severity written out (never color alone) and three plain buttons.
 * Tapping outside does nothing, so it cannot be closed by accident.
 */
export function RiskAlertDialog({
  event,
  thresholds,
  current,
  waiting,
  remindMinutes,
  onUnderstand,
  onDetails,
  onLater,
}: RiskAlertDialogProps) {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const c = colors.risk[event.level];
  const advice = adviceForEvent(event, thresholds);
  const p = event.parameter;

  const urgency = t(`alertPopup.urgency.${event.level}`);
  const title = t(`alertPopup.title.${event.level}`);
  const issue = advice.issueKey ? t(advice.issueKey) : event.message;
  const where = [event.location ? sectionName(event.location) : null, event.houseName].filter(Boolean).join(' · ');
  const action = advice.actionKey
    ? t(advice.actionKey)
    : event.alertType === 'health'
      ? t('alertPopup.genericAction')
      : null;
  const levelName = (l: RiskLevel) => t(`risk.level.${l}`);

  const facts: { label: string; value: string }[] = [];
  if (p && event.value !== null) {
    const reading = formatValue(p, event.value, event.belowDetection);
    facts.push({
      label: t('alertPopup.reading'),
      value: event.estimated ? t('alertPopup.estimate', { value: reading }) : reading,
    });
  }
  if (p && advice.limit) {
    facts.push({
      label: t('alertPopup.limit'),
      value: t(
        p === 'ammonia' && advice.limit.side === 'above'
          ? 'alertPopup.limitAtOrAbove'
          : advice.limit.side === 'above'
            ? 'alertPopup.limitAbove'
            : 'alertPopup.limitBelow',
        {
          value: formatLimit(p, advice.limit.value),
          level: levelName(event.level),
        },
      ),
    });
  }
  if (p && thresholds.length) {
    facts.push({ label: t('alertPopup.safeRange'), value: formatSafeRange(p, thresholds) });
  }
  facts.push({ label: t('alertPopup.detected'), value: formatDateTime(event.detectedAt) });
  if (p) {
    const nowValue = current ? formatValue(p, current.value, current.belowDetection) : '';
    facts.push({
      label: t('alertPopup.now'),
      value: !current
        ? t('alertPopup.nowUnknown')
        : current.level === 'low'
          ? t('alertPopup.nowNormal', { value: nowValue })
          : t('alertPopup.nowLevel', { level: levelName(current.level), value: nowValue }),
    });
  }

  const high = event.level === 'high';
  const announcement = [urgency, title, issue, where, action ? `${t('alertPopup.whatToDo')}: ${action}` : null]
    .filter(Boolean)
    .join('. ');

  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(announcement);
    // Announce each new condition or level once, not on every reading refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event.key, event.level]);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onLater} statusBarTranslucent>
      <View style={[styles.backdrop, { backgroundColor: colors.overlay }]}>
        <View
          style={[styles.card, { borderColor: c.solid }]}
          accessibilityViewIsModal
          accessibilityLiveRegion="assertive"
          testID="risk-alert-dialog"
        >
          <ScrollView contentContainerStyle={styles.scroll} bounces={false}>
            <View style={[styles.header, { backgroundColor: c.solid }]}>
              <Icon name={RISK_ICON[event.level]} size={60} color={c.onSolid} />
              <View style={styles.flex}>
                <Text variant="label" color={c.onSolid} style={styles.urgency}>
                  {urgency}
                </Text>
                <Text variant="heading" color={c.onSolid} style={styles.title} accessibilityRole="header">
                  {title}
                </Text>
                {event.isCritical ? (
                  <View style={[styles.chip, { borderColor: c.onSolid }]}>
                    <Text variant="label" color={c.onSolid}>
                      {t('alerts.critical')}
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>

            <View style={styles.body}>
              <View style={styles.block}>
                <Text variant="caption" color="textMuted">
                  {t('alertPopup.happened')}
                </Text>
                {issue ? <Text variant="subheading">{issue}</Text> : null}
                {where ? <Text variant="bodyStrong">{where}</Text> : null}
              </View>

              <View style={styles.facts}>
                {facts.map((f) => (
                  <View key={f.label} style={styles.fact} accessible accessibilityLabel={`${f.label}: ${f.value}`}>
                    <Text color="textMuted" style={styles.factLabel}>
                      {f.label}
                    </Text>
                    <Text variant="bodyStrong" style={styles.factValue}>
                      {f.value}
                    </Text>
                  </View>
                ))}
              </View>

              {action ? (
                <View style={[styles.todo, { backgroundColor: c.bg, borderColor: c.fg }]}>
                  <Text variant="heading" color={c.fg}>
                    {t('alertPopup.whatToDo')}
                  </Text>
                  <Text variant="subheading" color={colors.text}>
                    {action}
                  </Text>
                </View>
              ) : null}

              {event.alertIds.length === 0 ? (
                <Text variant="caption" color="textMuted">
                  {t('alertPopup.notSaved')}
                </Text>
              ) : null}
              {waiting > 0 ? (
                <Text variant="bodyStrong" align="center">
                  {t('alertPopup.waiting', { count: waiting })}
                </Text>
              ) : null}

              <View style={styles.actions}>
                <Button label={t('alertPopup.understand')} icon="check" fullWidth onPress={onUnderstand} />
                {onDetails ? (
                  <Button label={t('alertPopup.details')} variant="secondary" fullWidth onPress={onDetails} />
                ) : null}
                <Button
                  label={high ? t('alertPopup.later') : t('alertPopup.dismiss')}
                  variant="outline"
                  fullWidth
                  onPress={onLater}
                  accessibilityHint={high ? t('alertPopup.laterHint', { minutes: remindMinutes }) : undefined}
                />
                {high ? (
                  <Text variant="caption" color="textMuted" align="center">
                    {t('alertPopup.laterHint', { minutes: remindMinutes })}
                  </Text>
                ) : null}
              </View>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    backdrop: { flex: 1, justifyContent: 'center', padding: t.spacing.lg },
    card: {
      maxHeight: '92%',
      width: '100%',
      maxWidth: 520,
      alignSelf: 'center',
      backgroundColor: t.colors.background,
      borderRadius: t.radius.xl,
      borderWidth: 3,
      overflow: 'hidden',
    },
    scroll: { flexGrow: 1 },
    header: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.md, padding: t.spacing.lg },
    flex: { flex: 1, gap: t.spacing.xs },
    urgency: { textTransform: 'uppercase', letterSpacing: 0.5 },
    title: { fontSize: 23, lineHeight: 30 },
    chip: {
      alignSelf: 'flex-start',
      borderWidth: 2,
      borderRadius: t.radius.pill,
      paddingHorizontal: t.spacing.sm,
      paddingVertical: 2,
    },
    body: { padding: t.spacing.lg, gap: t.spacing.lg },
    block: { gap: t.spacing.xs },
    facts: { gap: t.spacing.sm },
    fact: { flexDirection: 'row', justifyContent: 'space-between', gap: t.spacing.md, flexWrap: 'wrap' },
    factLabel: { minWidth: 90 },
    factValue: { flexShrink: 1, textAlign: 'right', marginLeft: 'auto' },
    todo: { gap: t.spacing.xs, padding: t.spacing.md, borderRadius: t.radius.md, borderWidth: 2 },
    actions: { gap: t.spacing.sm },
  }),
);

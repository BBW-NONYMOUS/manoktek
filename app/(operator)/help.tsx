import { router } from 'expo-router';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Accordion, Bullet, Button, GlowBackground, Logo, Text } from '@/components';
import { useThresholds } from '@/features/dashboard/hooks';
import { useT } from '@/i18n';
import { UNIT } from '@/lib/format';
import { PARAMETERS, type Parameter, type RiskLevel, type ThresholdBand } from '@/shared/risk';
import { fonts, makeStyles } from '@/theme';

const n = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

/** "28–32 °C", "≥ 35 °C" or "16–24 ppm / ≤ 10 ppm" for every band of one level. */
function rangesFor(parameter: Parameter, level: RiskLevel, thresholds: readonly ThresholdBand[]): string {
  const unit = parameter === 'humidity' ? '%' : ` ${UNIT[parameter]}`;
  const parts = thresholds
    .filter((b) => b.parameter === parameter && b.risk_level === level)
    .sort((a, b) => (a.min_value ?? -Infinity) - (b.min_value ?? -Infinity))
    .map((b) => {
      if (b.min_value === null && b.max_value !== null) return `≤ ${n(b.max_value)}${unit}`;
      if (b.max_value === null && b.min_value !== null) return `≥ ${n(b.min_value)}${unit}`;
      return `${n(b.min_value ?? 0)}–${n(b.max_value ?? 0)}${unit}`;
    });
  return parts.length ? parts.join(' / ') : '—';
}

/**
 * Figma "Help" FAQ: Getting Started, Monitoring & Alerts (risk colors with
 * the thresholds actually in use), Control & Settings, Troubleshooting.
 */
export default function HelpScreen() {
  const t = useT();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const thresholds = useThresholds();
  const bands = thresholds.data ?? [];

  const ranges = (level: RiskLevel) =>
    t(
      'faq.monitoring.ranges',
      Object.fromEntries(PARAMETERS.map((p) => [p, rangesFor(p, level, bands)])) as Record<Parameter, string>,
    );

  const levels = [
    { level: 'low', name: t('faq.monitoring.low'), body: t('faq.monitoring.lowBody') },
    { level: 'moderate', name: t('faq.monitoring.moderate'), body: t('faq.monitoring.moderateBody') },
    { level: 'high', name: t('faq.monitoring.high'), body: t('faq.monitoring.highBody') },
  ] as const;

  return (
    <View style={styles.fill}>
      <GlowBackground />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 24 }]}
      >
        <Logo width={Math.min(350, width - 48)} style={styles.logo} />
        <Text style={styles.title} accessibilityRole="header">
          {t('faq.title')}
        </Text>

        <Accordion title={t('faq.gettingStarted.title')} initiallyOpen>
          <Bullet>{t('faq.gettingStarted.whatIs')}</Bullet>
          <Bullet>{t('faq.gettingStarted.account')}</Bullet>
        </Accordion>

        <Accordion title={t('faq.monitoring.title')}>
          {levels.map((l) => (
            <View key={l.level}>
              <Bullet>
                <Text style={styles.strong}>{l.name}</Text>
                {l.body}
              </Bullet>
              <Bullet level={1}>{ranges(l.level)}</Bullet>
            </View>
          ))}
          <Bullet>
            {t('help.unknown.title')}: {t('help.unknown.body')}
          </Bullet>
          <Bullet>{t('help.note')}</Bullet>
        </Accordion>

        <Accordion title={t('faq.control.title')}>
          <Bullet>
            {t('faq.control.operate')}
            <Text style={styles.strong}>{t('faq.control.operateBold')}</Text>
            {t('faq.control.operateEnd')}
          </Bullet>
          <Bullet>
            {t('faq.control.silence')}
            <Text style={styles.strong}>{t('faq.control.mute')}</Text>
            {t('faq.control.or')}
            <Text style={styles.strong}>{t('faq.control.vibration')}</Text>
            {t('faq.control.end')}
          </Bullet>
          <Bullet>{t('help.autoBody')}</Bullet>
        </Accordion>

        <Accordion title={t('faq.troubleshooting.title')}>
          <Bullet>{t('faq.troubleshooting.notUpdating')}</Bullet>
          <Bullet>
            <Text style={styles.strong}>{t('help.offlineTitle')}: </Text>
            {t('help.offlineBody')}
          </Bullet>
          <Bullet>
            <Text style={styles.strong}>{t('help.gapTitle')}: </Text>
            {t('help.gapBody')}
          </Bullet>
        </Accordion>

        <View style={styles.returnRow}>
          <Button
            label={t('menu.returnBack')}
            variant="outline"
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
          />
        </View>
      </ScrollView>
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    fill: { flex: 1, backgroundColor: t.colors.background },
    content: { flexGrow: 1, paddingHorizontal: 20, gap: t.spacing.md },
    logo: { alignSelf: 'center' },
    title: { fontFamily: fonts.slabBold, fontSize: 35, lineHeight: 45, color: t.colors.text },
    strong: { fontFamily: fonts.uiBoldItalic },
    returnRow: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 'auto', paddingTop: t.spacing.xl },
  }),
);

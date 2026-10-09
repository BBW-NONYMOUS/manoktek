import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';

import {
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  ListSkeleton,
  RiskBadge,
  Screen,
  SegmentedControl,
  Text,
  TextField,
} from '@/components';
import { api, ApiError } from '@/data';
import { qk } from '@/data/query-keys';
import { checkDraft, emptyDraft, toDraft, type DraftBand } from '@/features/admin/thresholds';
import { useThresholds } from '@/features/dashboard/hooks';
import { useT } from '@/i18n';
import { UNIT } from '@/lib/format';
import {
  classifyReading,
  DEFAULT_THRESHOLDS,
  PARAMETERS,
  RISK_LEVELS,
  type Parameter,
  type RiskLevel,
  type ThresholdBand,
} from '@/shared/risk';
import { makeStyles, useTheme } from '@/theme';

const LEVEL_LABEL: Record<RiskLevel, string> = { low: 'Low', moderate: 'Moderate', high: 'High' };

export default function ThresholdsScreen() {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const thresholds = useThresholds();
  const [parameter, setParameter] = useState<Parameter>('temperature');
  const [editedDrafts, setDrafts] = useState<Record<Parameter, DraftBand[]> | null>(null);
  const [sample, setSample] = useState({ temperature: '33', humidity: '75', ammonia: '20' });

  // Follow server values until the user starts editing, then preserve the draft.
  const drafts = useMemo(
    () =>
      editedDrafts ??
      (thresholds.data
        ? {
            temperature: toDraft(thresholds.data, 'temperature'),
            humidity: toDraft(thresholds.data, 'humidity'),
            ammonia: toDraft(thresholds.data, 'ammonia'),
          }
        : null),
    [editedDrafts, thresholds.data],
  );

  const results = useMemo(() => {
    if (!drafts) return null;
    return {
      temperature: checkDraft('temperature', drafts.temperature),
      humidity: checkDraft('humidity', drafts.humidity),
      ammonia: checkDraft('ammonia', drafts.ammonia),
    };
  }, [drafts]);

  const save = useMutation({
    mutationFn: ({ p, bands }: { p: Parameter; bands: ThresholdBand[] }) => api.saveThresholds(p, bands),
    onSuccess: async (_saved, { p }) => {
      await queryClient.invalidateQueries({ queryKey: qk.thresholds });
      Alert.alert('Saved', `${t(`param.${p}`)} thresholds updated. Sensors pick them up on their next config check.`);
    },
    onError: (e) => Alert.alert('Not saved', e instanceof ApiError ? e.message : String(e)),
  });

  if (thresholds.isPending || !drafts || !results) {
    return (
      <Screen>
        {thresholds.error ? (
          <EmptyState
            tone="error"
            title={t('common.errorTitle')}
            message={thresholds.error.message}
            actionLabel={t('common.retry')}
            onAction={() => thresholds.refetch()}
          />
        ) : (
          <ListSkeleton rows={5} />
        )}
      </Screen>
    );
  }

  const draft = drafts[parameter];
  const result = results[parameter];
  const update = (rows: DraftBand[]) => setDrafts({ ...drafts, [parameter]: rows });
  const patch = (key: string, change: Partial<DraftBand>) =>
    update(draft.map((d) => (d.key === key ? { ...d, ...change } : d)));
  const general = result.issues.filter((i) => i.index === null);

  // Live preview uses the DRAFT bands for every parameter (whatever is valid).
  const previewBands = PARAMETERS.flatMap((p) => results[p].bands);
  const num = (s: string) => (s.trim() === '' || !Number.isFinite(Number(s)) ? null : Number(s));
  const preview = classifyReading(
    { temperature: num(sample.temperature), humidity: num(sample.humidity), ammonia: num(sample.ammonia) },
    previewBands,
  );

  const resetDefaults = () =>
    Alert.alert(
      'Reset to defaults?',
      `Replace the ${t(`param.${parameter}`).toLowerCase()} ranges with the paper's defaults. You still need to tap Save.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Reset', onPress: () => update(toDraft(DEFAULT_THRESHOLDS, parameter)) },
      ],
    );

  return (
    <Screen>
      <SegmentedControl
        accessibilityLabel="Parameter"
        options={PARAMETERS.map((p) => ({ value: p, label: t(`param.${p}`) }))}
        value={parameter}
        onChange={setParameter}
      />

      <Text color="textMuted">
        Ranges go from lowest to highest value. Leave Min empty for “and below”, Max empty for “and above”. A value
        exactly on an edge counts as the lower-risk range.
      </Text>

      {general.map((i) => (
        <Banner key={i.message} tone="danger" icon="alert-circle-outline" message={i.message} />
      ))}

      {draft.map((d, idx) => {
        const rowIssues = result.issues.filter((i) => i.index === idx);
        return (
          <Card key={d.key} style={[styles.band, { borderLeftColor: colors.risk[d.risk_level].solid }]}>
            <View style={styles.bandHeader}>
              <View style={styles.levels} accessibilityRole="radiogroup" accessibilityLabel="Risk level">
                {RISK_LEVELS.map((l) => (
                  <Pressable
                    key={l}
                    onPress={() => patch(d.key, { risk_level: l })}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: d.risk_level === l }}
                    accessibilityLabel={LEVEL_LABEL[l]}
                    style={[
                      styles.levelChip,
                      d.risk_level === l && { backgroundColor: colors.risk[l].bg, borderColor: colors.risk[l].solid },
                    ]}
                  >
                    <Text variant="label" color={d.risk_level === l ? colors.risk[l].fg : 'textMuted'}>
                      {LEVEL_LABEL[l]}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <Pressable
                onPress={() => update(draft.filter((x) => x.key !== d.key))}
                accessibilityRole="button"
                accessibilityLabel="Remove this range"
                hitSlop={8}
                style={styles.remove}
              >
                <Icon name="trash-can-outline" size={22} color={colors.risk.high.fg} />
              </Pressable>
            </View>
            <View style={styles.minMax}>
              <View style={styles.flex}>
                <TextField
                  label={`Min (${UNIT[parameter]})`}
                  value={d.min}
                  onChangeText={(v) => patch(d.key, { min: v })}
                  keyboardType="numbers-and-punctuation"
                  placeholder="no limit"
                />
              </View>
              <View style={styles.flex}>
                <TextField
                  label={`Max (${UNIT[parameter]})`}
                  value={d.max}
                  onChangeText={(v) => patch(d.key, { max: v })}
                  keyboardType="numbers-and-punctuation"
                  placeholder="no limit"
                />
              </View>
            </View>
            {rowIssues.map((i) => (
              <Text key={i.message} variant="caption" color={colors.risk.high.fg}>
                {i.message}
              </Text>
            ))}
          </Card>
        );
      })}

      <View style={styles.actions}>
        <Button
          label="Add range"
          variant="secondary"
          icon="plus"
          onPress={() => update([...draft, emptyDraft()])}
          compact
        />
        <Button label="Reset to defaults" variant="ghost" icon="restore" onPress={resetDefaults} compact />
      </View>

      <Button
        label={`Save ${t(`param.${parameter}`).toLowerCase()} ranges`}
        icon="content-save-outline"
        disabled={result.issues.length > 0}
        loading={save.isPending}
        onPress={() => save.mutate({ p: parameter, bands: result.bands })}
      />

      <Card style={styles.preview}>
        <Text variant="heading">Live preview</Text>
        <Text color="textMuted">Type a sample reading to see how the ranges above would classify it.</Text>
        <View style={styles.minMax}>
          {PARAMETERS.map((p) => (
            <View key={p} style={styles.flex}>
              <TextField
                label={`${t(`param.${p}`)} (${UNIT[p]})`}
                value={sample[p]}
                onChangeText={(v) => setSample({ ...sample, [p]: v })}
                keyboardType="decimal-pad"
              />
              <RiskBadge level={preview[p].level} size="sm" short />
            </View>
          ))}
        </View>
        <View style={styles.overall}>
          <Text variant="bodyStrong">Overall (highest wins):</Text>
          <RiskBadge level={preview.overall} />
        </View>
      </Card>
    </Screen>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    flex: { flex: 1, gap: t.spacing.xs },
    band: { gap: t.spacing.md, borderLeftWidth: 6 },
    bandHeader: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm },
    levels: { flexDirection: 'row', gap: t.spacing.xs, flex: 1, flexWrap: 'wrap' },
    levelChip: {
      minHeight: 40,
      paddingHorizontal: t.spacing.md,
      borderRadius: t.radius.pill,
      borderWidth: 1.5,
      borderColor: t.colors.border,
      justifyContent: 'center',
    },
    remove: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
    minMax: { flexDirection: 'row', gap: t.spacing.md },
    actions: { flexDirection: 'row', gap: t.spacing.md, flexWrap: 'wrap' },
    preview: { gap: t.spacing.md },
    overall: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.md },
  }),
);

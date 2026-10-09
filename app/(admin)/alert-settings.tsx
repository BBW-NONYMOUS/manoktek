import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { Alert, StyleSheet } from 'react-native';
import { z } from 'zod';

import { Button, Card, EmptyState, ListSkeleton, Screen, SwitchRow, Text, TextField } from '@/components';
import { api, ApiError, type AlertSettings } from '@/data';
import { qk } from '@/data/query-keys';
import { fromNumber, numberString, toNumber } from '@/features/admin/forms';
import { useAlertSettings } from '@/features/admin/hooks';
import { useT } from '@/i18n';
import { formatDateTime } from '@/lib/format';
import { makeStyles } from '@/theme';

// Limits mirror the CHECK constraints on public.alert_settings.
const schema = z.object({
  notification_interval_minutes: numberString({ min: 1, max: 1440, integer: true }),
  standard_confirm_records: numberString({ min: 1, max: 12, integer: true }),
  critical_confirm_readings: numberString({ min: 2, max: 10, integer: true }),
  critical_window_seconds: numberString({ min: 10, max: 300, integer: true }),
  offline_timeout_minutes: numberString({ min: 1, max: 60, integer: true }),
  command_timeout_seconds: numberString({ min: 10, max: 600, integer: true }),
  manual_override_minutes: numberString({ min: 1, max: 1440, integer: true }),
  offline_command_max_minutes: numberString({ min: 1, max: 120, integer: true }),
  min_run_minutes: numberString({ min: 0, max: 60, integer: true }),
  temp_hysteresis: numberString({ min: 0, max: 10 }),
  humidity_hysteresis: numberString({ min: 0, max: 20 }),
  ammonia_hysteresis: numberString({ min: 0, max: 20 }),
  push_moderate: z.boolean(),
});
type FormValues = z.infer<typeof schema>;
type NumericKey = Exclude<keyof FormValues, 'push_moderate'>;

const toForm = (s: AlertSettings): FormValues => ({
  notification_interval_minutes: fromNumber(s.notification_interval_minutes),
  standard_confirm_records: fromNumber(s.standard_confirm_records),
  critical_confirm_readings: fromNumber(s.critical_confirm_readings),
  critical_window_seconds: fromNumber(s.critical_window_seconds),
  offline_timeout_minutes: fromNumber(s.offline_timeout_minutes),
  command_timeout_seconds: fromNumber(s.command_timeout_seconds),
  manual_override_minutes: fromNumber(s.manual_override_minutes),
  offline_command_max_minutes: fromNumber(s.offline_command_max_minutes),
  min_run_minutes: fromNumber(s.min_run_minutes),
  temp_hysteresis: fromNumber(s.temp_hysteresis),
  humidity_hysteresis: fromNumber(s.humidity_hysteresis),
  ammonia_hysteresis: fromNumber(s.ammonia_hysteresis),
  push_moderate: s.push_moderate,
});

/** Notification cooldown, confirmation rules, persistence and actuator timing. */
export default function AlertSettingsScreen() {
  const t = useT();
  const styles = useStyles();
  const queryClient = useQueryClient();
  const settings = useAlertSettings();
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    values: settings.data ? toForm(settings.data) : undefined,
  });

  if (settings.isPending || settings.error) {
    return (
      <Screen>
        {settings.error ? (
          <EmptyState
            tone="error"
            title={t('common.errorTitle')}
            message={settings.error.message}
            actionLabel={t('common.retry')}
            onAction={() => settings.refetch()}
          />
        ) : (
          <ListSkeleton rows={5} />
        )}
      </Screen>
    );
  }

  const submit = form.handleSubmit(async (v) => {
    const { push_moderate, ...nums } = v;
    const patch: Partial<AlertSettings> = { push_moderate };
    for (const [k, val] of Object.entries(nums) as [NumericKey, string][]) patch[k] = toNumber(val);
    try {
      await api.saveAlertSettings(patch);
      await queryClient.invalidateQueries({ queryKey: qk.admin.settings });
      Alert.alert('Saved', 'Sensors pick up the new settings on their next config check.');
    } catch (e) {
      Alert.alert('Not saved', e instanceof ApiError ? e.message : String(e));
    }
  });

  const field = (name: NumericKey, label: string, hint: string) => (
    <Controller
      control={form.control}
      name={name}
      render={({ field: f, fieldState }) => (
        <TextField
          label={label}
          hint={hint}
          value={f.value}
          onChangeText={f.onChange}
          error={fieldState.error?.message}
          keyboardType="decimal-pad"
        />
      )}
    />
  );

  return (
    <Screen>
      <Card style={styles.card}>
        <Text variant="heading">Notifications</Text>
        {field(
          'notification_interval_minutes',
          'Repeat interval (minutes)',
          'The same problem is not pushed again within this time, unless it gets worse.',
        )}
        <Controller
          control={form.control}
          name="push_moderate"
          render={({ field: f }) => (
            <SwitchRow
              label="Push Moderate warnings"
              hint="High risk is always pushed."
              value={f.value}
              onChange={f.onChange}
            />
          )}
        />
      </Card>

      <Card style={styles.card}>
        <Text variant="heading">Confirmation (false-alarm control)</Text>
        {field(
          'standard_confirm_records',
          'Standard warning — consecutive 5-minute records',
          'Default 2: the same parameter must be abnormal twice in a row.',
        )}
        {field('critical_confirm_readings', 'Critical — consecutive raw readings', 'Default 3 readings…')}
        {field('critical_window_seconds', 'Critical — within (seconds)', '…within about 30 seconds.')}
      </Card>

      <Card style={styles.card}>
        <Text variant="heading">Devices and actuators</Text>
        {field(
          'offline_timeout_minutes',
          'Mark offline after (minutes)',
          'No heartbeat for this long → node shown as offline.',
        )}
        {field('command_timeout_seconds', 'Remote command timeout (seconds)', 'Unanswered commands expire after this.')}
        {field('manual_override_minutes', 'Manual override lasts (minutes)', 'Then automatic control resumes.')}
        {field(
          'offline_command_max_minutes',
          'Offline command limit (minutes)',
          'A fan/lamp command made while the phone had no internet is sent only if the internet returns within this time; otherwise it is cancelled.',
        )}
        {field('min_run_minutes', 'Fan / heat lamp minimum run (minutes)', 'Prevents rapid on-off switching.')}
        {field('temp_hysteresis', 'Temperature margin (°C)', 'Turn off only when this far back inside the safe range.')}
        {field('humidity_hysteresis', 'Humidity margin (%)', '')}
        {field('ammonia_hysteresis', 'Ammonia margin (ppm)', '')}
      </Card>

      <Button
        label="Save settings"
        icon="content-save-outline"
        loading={form.formState.isSubmitting}
        onPress={() => void submit()}
      />
      {settings.data ? (
        <Text variant="caption" color="textMuted" align="center">
          Last changed {formatDateTime(settings.data.updated_at)}
        </Text>
      ) : null}
    </Screen>
  );
}

const useStyles = makeStyles((t) => StyleSheet.create({ card: { gap: t.spacing.md } }));

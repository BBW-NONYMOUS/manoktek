import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Alert, StyleSheet, View } from 'react-native';
import { z } from 'zod';

import { Button, Card, ChoiceChips, EmptyState, ListSkeleton, Screen, Text, TextField } from '@/components';
import { api, ApiError, type Device } from '@/data';
import { qk } from '@/data/query-keys';
import { fromNumber, numberString, toNumber } from '@/features/admin/forms';
import { useAllDevices, useProfiles } from '@/features/admin/hooks';
import { useT } from '@/i18n';
import { formatDateTime } from '@/lib/format';
import { makeStyles } from '@/theme';

const schema = z.object({
  temp_offset: numberString({ min: -10, max: 10 }),
  humidity_offset: numberString({ min: -20, max: 20 }),
  mq137_r0: numberString({ min: 0.0001, max: 1000 }),
  mq137_curve_a: numberString({ min: 0.0001, max: 100000 }),
  mq137_curve_b: numberString({ min: -20, max: 20 }),
  calibration_notes: z.string().trim().max(500),
});
type FormValues = z.infer<typeof schema>;

/** Per-device DHT22 offsets and MQ-137 curve (ppm = a · (Rs/R0)^b), with notes and date. */
export default function CalibrationScreen() {
  const t = useT();
  const devices = useAllDevices();
  const profiles = useProfiles();
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const device = devices.data?.find((d) => d.id === deviceId) ?? devices.data?.[0] ?? null;

  if (devices.isPending) {
    return (
      <Screen>
        <ListSkeleton rows={4} />
      </Screen>
    );
  }
  if (!device) {
    return (
      <Screen>
        <EmptyState
          icon="access-point-off"
          title="No sensor nodes yet"
          message="Register a node under Houses & sensors first."
        />
      </Screen>
    );
  }

  const by = profiles.data?.find((p) => p.id === device.calibrated_by);

  return (
    <Screen>
      <ChoiceChips
        label="Sensor node"
        options={(devices.data ?? []).map((d) => ({
          value: d.id,
          label: `${d.device_name} (${t(`location.${d.node_location}`)})`,
        }))}
        value={device.id}
        onChange={setDeviceId}
      />
      <Text color="textMuted">
        Last calibrated: {formatDateTime(device.calibrated_at)}
        {by ? ` by ${by.full_name ?? by.username}` : ''}
      </Text>
      {/* Keyed so the form only resets when switching node or after a save — not on every live status update. */}
      <CalibrationForm key={`${device.id}|${device.calibrated_at}`} device={device} />
    </Screen>
  );
}

function CalibrationForm({ device }: { device: Device }) {
  const styles = useStyles();
  const queryClient = useQueryClient();
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      temp_offset: fromNumber(device.temp_offset),
      humidity_offset: fromNumber(device.humidity_offset),
      mq137_r0: fromNumber(device.mq137_r0),
      mq137_curve_a: fromNumber(device.mq137_curve_a),
      mq137_curve_b: fromNumber(device.mq137_curve_b),
      calibration_notes: device.calibration_notes ?? '',
    },
  });

  const submit = form.handleSubmit(async (v) => {
    try {
      await api.saveCalibration(device.id, {
        temp_offset: toNumber(v.temp_offset),
        humidity_offset: toNumber(v.humidity_offset),
        mq137_r0: toNumber(v.mq137_r0),
        mq137_curve_a: toNumber(v.mq137_curve_a),
        mq137_curve_b: toNumber(v.mq137_curve_b),
        calibration_notes: v.calibration_notes || null,
      });
      await queryClient.invalidateQueries({ queryKey: qk.admin.devices });
      Alert.alert('Calibration saved', 'The sensor applies it on its next config check.');
    } catch (e) {
      Alert.alert('Not saved', e instanceof ApiError ? e.message : String(e));
    }
  });

  const field = (name: Exclude<keyof FormValues, 'calibration_notes'>, label: string, hint?: string) => (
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
          keyboardType="numbers-and-punctuation"
        />
      )}
    />
  );

  return (
    <>
      <Card style={styles.card}>
        <Text variant="heading">DHT22 (temperature & humidity)</Text>
        <View style={styles.row}>
          <View style={styles.flex}>{field('temp_offset', 'Temperature offset (°C)', 'Added to every reading')}</View>
          <View style={styles.flex}>{field('humidity_offset', 'Humidity offset (%)')}</View>
        </View>
      </Card>

      <Card style={styles.card}>
        <Text variant="heading">MQ-137 (ammonia)</Text>
        <Text variant="caption" color="textMuted">
          ppm = a × (Rs / R0)^b — R0 is the sensor resistance in clean air after preheating.
        </Text>
        {field('mq137_r0', 'R0 (kΩ)')}
        <View style={styles.row}>
          <View style={styles.flex}>{field('mq137_curve_a', 'Curve a')}</View>
          <View style={styles.flex}>{field('mq137_curve_b', 'Curve b')}</View>
        </View>
      </Card>

      <Card style={styles.card}>
        <Controller
          control={form.control}
          name="calibration_notes"
          render={({ field: f }) => (
            <TextField
              label="Notes"
              value={f.value}
              onChangeText={f.onChange}
              multiline
              style={styles.notes}
              placeholder="Reference device, conditions, who calibrated…"
            />
          )}
        />
        <Button
          label="Save calibration"
          icon="content-save-outline"
          loading={form.formState.isSubmitting}
          onPress={() => void submit()}
        />
      </Card>
    </>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    card: { gap: t.spacing.md },
    row: { flexDirection: 'row', gap: t.spacing.md },
    flex: { flex: 1 },
    notes: { minHeight: 96, textAlignVertical: 'top', paddingTop: t.spacing.md },
  }),
);

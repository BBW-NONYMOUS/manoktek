import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Alert, StyleSheet } from 'react-native';
import { z } from 'zod';

import { Banner, Button, Card, ChoiceChips, Screen, Text, TextField } from '@/components';
import { api, ApiError, type NodeLocation } from '@/data';
import { qk } from '@/data/query-keys';
import { serialIdField, toNullableText } from '@/features/admin/forms';
import { useAllDevices, useProfiles } from '@/features/admin/hooks';
import { useHouses } from '@/features/dashboard/hooks';
import { makeStyles } from '@/theme';

const schema = z.object({
  device_name: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{3,40}$/, '3–40 letters, numbers, dashes'),
  house_id: z.string().min(1, 'Choose a poultry house'),
  node_location: z.enum(['center', 'front', 'middle', 'rear']),
  assigned_user_id: z.string(),
  serial_id: serialIdField,
});
type FormValues = z.infer<typeof schema>;

/** Register an ESP32 node, set its position and operator, and issue its device key. */
export default function DeviceFormScreen() {
  const styles = useStyles();
  const queryClient = useQueryClient();
  const { id, houseId } = useLocalSearchParams<{ id?: string; houseId?: string }>();
  const houses = useHouses();
  const devices = useAllDevices();
  const profiles = useProfiles();
  const existing = id ? devices.data?.find((d) => d.id === id) : undefined;
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState<string | null>(null);

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    values: existing
      ? {
          device_name: existing.device_name,
          house_id: existing.house_id,
          node_location: existing.node_location,
          assigned_user_id: existing.assigned_user_id ?? '',
          serial_id: existing.serial_id ?? '',
        }
      : undefined,
    defaultValues: {
      device_name: '',
      house_id: houseId ?? '',
      node_location: 'center',
      assigned_user_id: '',
      serial_id: '',
    },
  });

  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: qk.admin.devices }),
      queryClient.invalidateQueries({ queryKey: qk.nodes }),
      queryClient.invalidateQueries({ queryKey: qk.houses }),
    ]);

  const submit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      await api.saveDevice({
        id: existing?.id,
        device_name: v.device_name,
        house_id: v.house_id,
        node_location: v.node_location,
        assigned_user_id: v.assigned_user_id || null,
        serial_id: toNullableText(v.serial_id),
      });
      await invalidate();
      router.back();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    }
  });

  const rotate = useMutation({
    mutationFn: () => api.rotateDeviceKey(existing!.id),
    onSuccess: (k) => setKey(k),
    onError: (e) => Alert.alert('Could not create key', e instanceof ApiError ? e.message : String(e)),
  });

  const confirmRotate = () =>
    Alert.alert(
      'Create a new device key?',
      'The old key stops working immediately. You must flash the new key onto this ESP32.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Create key', style: 'destructive', onPress: () => rotate.mutate() },
      ],
    );

  const operators = (profiles.data ?? []).filter((p) => p.is_active);

  return (
    <Screen>
      <Text variant="title" accessibilityRole="header">
        {existing ? `Sensor ${existing.device_name}` : 'Add sensor node'}
      </Text>
      {error ? <Banner tone="danger" icon="alert-circle-outline" message={error} /> : null}

      <Card style={styles.card}>
        <Controller
          control={form.control}
          name="device_name"
          render={({ field, fieldState }) => (
            <TextField
              label="Device name"
              value={field.value}
              onChangeText={field.onChange}
              error={fieldState.error?.message}
              autoCapitalize="characters"
              hint="e.g. MT-GH-REAR"
            />
          )}
        />
        <Controller
          control={form.control}
          name="serial_id"
          render={({ field, fieldState }) => (
            <TextField
              label="Serial key id"
              value={field.value}
              onChangeText={field.onChange}
              error={fieldState.error?.message}
              autoCapitalize="characters"
              hint="Printed on the ESP32, e.g. MANOKTEK-ESP32-001"
            />
          )}
        />
        <Controller
          control={form.control}
          name="house_id"
          render={({ field, fieldState }) => (
            <ChoiceChips
              label="Poultry house"
              options={(houses.data ?? []).map((h) => ({ value: h.id, label: h.name }))}
              value={field.value || null}
              onChange={field.onChange}
              error={fieldState.error?.message}
            />
          )}
        />
        <Controller
          control={form.control}
          name="node_location"
          render={({ field }) => (
            <ChoiceChips<NodeLocation>
              label="Position in the house"
              options={[
                { value: 'center', label: 'Center (single node)' },
                { value: 'front', label: 'Front' },
                { value: 'middle', label: 'Middle' },
                { value: 'rear', label: 'Rear' },
              ]}
              value={field.value}
              onChange={field.onChange}
            />
          )}
        />
        <Controller
          control={form.control}
          name="assigned_user_id"
          render={({ field }) => (
            <ChoiceChips
              label="Assigned operator"
              options={[
                { value: '', label: 'Unassigned' },
                ...operators.map((p) => ({ value: p.id, label: p.full_name ?? p.username })),
              ]}
              value={field.value}
              onChange={field.onChange}
            />
          )}
        />
        <Button
          label="Save"
          icon="content-save-outline"
          loading={form.formState.isSubmitting}
          onPress={() => void submit()}
        />
      </Card>

      {existing ? (
        <Card style={styles.card}>
          <Text variant="heading">Device key</Text>
          <Text color="textMuted">
            The ESP32 uses its device ID and this key to send readings. Only a hash is stored; the key is shown once.
          </Text>
          <Text variant="caption" selectable>
            Device ID: {existing.id}
          </Text>
          {key ? (
            <>
              <Banner tone="warning" icon="key-variant" message="Copy this key now — it will not be shown again." />
              <Text variant="bodyStrong" selectable style={styles.key}>
                {key}
              </Text>
            </>
          ) : null}
          <Button
            label="Create new key"
            variant="secondary"
            icon="key-plus"
            loading={rotate.isPending}
            onPress={confirmRotate}
          />
        </Card>
      ) : null}
    </Screen>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    card: { gap: t.spacing.lg },
    key: {
      fontFamily: 'monospace',
      padding: t.spacing.md,
      backgroundColor: t.colors.surfaceMuted,
      borderRadius: t.radius.md,
    },
  }),
);

import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { StyleSheet } from 'react-native';
import { z } from 'zod';

import { Banner, Button, Card, ChoiceChips, Screen, Text, TextField } from '@/components';
import { api, ApiError, type HouseClassification } from '@/data';
import { qk } from '@/data/query-keys';
import { fromNumber, numberString, suggestClassification, toNumber } from '@/features/admin/forms';
import { useHouses } from '@/features/dashboard/hooks';
import { makeStyles } from '@/theme';

const schema = z.object({
  name: z.string().trim().min(2, 'Enter a name'),
  classification: z.enum(['backyard', 'small', 'medium']),
  length_m: numberString({ min: 0.5, max: 500 }),
  width_m: numberString({ min: 0.5, max: 500 }),
  chick_count: numberString({ min: 0, max: 20000, integer: true }),
  location: z.string().trim().max(120),
});
type FormValues = z.infer<typeof schema>;

/** Register or edit a poultry house. Floor area is computed (and stored as a generated column). */
export default function HouseFormScreen() {
  const styles = useStyles();
  const queryClient = useQueryClient();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const houses = useHouses();
  const existing = id ? houses.data?.find((h) => h.id === id) : undefined;
  const [error, setError] = useState<string | null>(null);

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    values: existing
      ? {
          name: existing.name,
          classification: existing.classification,
          length_m: fromNumber(existing.length_m),
          width_m: fromNumber(existing.width_m),
          chick_count: fromNumber(existing.chick_count),
          location: existing.location ?? '',
        }
      : undefined,
    defaultValues: { name: '', classification: 'backyard', length_m: '', width_m: '', chick_count: '0', location: '' },
  });
  const [length, width, chicks] = useWatch({ control: form.control, name: ['length_m', 'width_m', 'chick_count'] });
  const area = Number(length) * Number(width);
  const suggested = Number.isFinite(Number(chicks)) && chicks !== '' ? suggestClassification(Number(chicks)) : null;

  const submit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      await api.saveHouse({
        id: existing?.id,
        name: v.name,
        classification: v.classification,
        length_m: toNumber(v.length_m),
        width_m: toNumber(v.width_m),
        chick_count: toNumber(v.chick_count),
        location: v.location || null,
      });
      await queryClient.invalidateQueries({ queryKey: qk.houses });
      await queryClient.invalidateQueries({ queryKey: qk.nodes });
      router.back();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    }
  });

  const numField = (name: 'length_m' | 'width_m' | 'chick_count', label: string) => (
    <Controller
      control={form.control}
      name={name}
      render={({ field, fieldState }) => (
        <TextField
          label={label}
          value={field.value}
          onChangeText={field.onChange}
          error={fieldState.error?.message}
          keyboardType="decimal-pad"
        />
      )}
    />
  );

  return (
    <Screen>
      <Text variant="title" accessibilityRole="header">
        {existing ? 'Edit poultry house' : 'Register poultry house'}
      </Text>
      {error ? <Banner tone="danger" icon="alert-circle-outline" message={error} /> : null}
      <Card style={styles.card}>
        <Controller
          control={form.control}
          name="name"
          render={({ field, fieldState }) => (
            <TextField
              label="Name"
              value={field.value}
              onChangeText={field.onChange}
              error={fieldState.error?.message}
            />
          )}
        />
        {numField('length_m', 'Length (m)')}
        {numField('width_m', 'Width (m)')}
        <Text variant="bodyStrong" accessibilityLiveRegion="polite">
          Floor area: {Number.isFinite(area) && area > 0 ? `${Math.round(area * 100) / 100} m²` : '—'}
        </Text>
        {numField('chick_count', 'Number of chicks')}
        <Controller
          control={form.control}
          name="classification"
          render={({ field }) => (
            <ChoiceChips<HouseClassification>
              label={`Classification${suggested ? ` (suggested: ${suggested})` : ''}`}
              options={[
                { value: 'backyard', label: 'Backyard' },
                { value: 'small', label: 'Small-scale' },
                { value: 'medium', label: 'Medium-scale' },
              ]}
              value={field.value}
              onChange={field.onChange}
            />
          )}
        />
        <Controller
          control={form.control}
          name="location"
          render={({ field }) => (
            <TextField label="Location / barangay" value={field.value} onChangeText={field.onChange} />
          )}
        />
        <Button
          label="Save"
          icon="content-save-outline"
          loading={form.formState.isSubmitting}
          onPress={() => void submit()}
        />
      </Card>
    </Screen>
  );
}

const useStyles = makeStyles((t) => StyleSheet.create({ card: { gap: t.spacing.lg } }));

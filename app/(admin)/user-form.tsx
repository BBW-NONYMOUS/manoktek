import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Alert, StyleSheet } from 'react-native';
import { z } from 'zod';

import { Banner, Button, Card, ChoiceChips, Screen, SwitchRow, Text, TextField } from '@/components';
import { api, ApiError, type Role } from '@/data';
import { qk } from '@/data/query-keys';
import { useAuth } from '@/features/auth/AuthProvider';
import { PH_MOBILE, USERNAME } from '@/features/admin/forms';
import { useProfiles } from '@/features/admin/hooks';
import { makeStyles } from '@/theme';

const base = {
  username: z.string().trim().regex(USERNAME, '3–40 letters, numbers, dots, dashes or underscores'),
  full_name: z.string().trim().max(80),
  contact_number: z
    .string()
    .trim()
    .refine((v) => v === '' || PH_MOBILE.test(v.replace(/[\s-]/g, '')), 'PH mobile number, e.g. 09171234567'),
  role: z.enum(['admin', 'operator']),
};
// Email and password are only entered (and validated) when creating a user.
const schemaFor = (editing: boolean) =>
  z.object({
    ...base,
    email: editing ? z.string() : z.string().trim().email('Enter a valid email address'),
    password: editing ? z.string() : z.string().min(8, 'Use at least 8 characters'),
  });
type FormValues = z.infer<ReturnType<typeof schemaFor>>;

/** Create or edit a user. Runs through the admin-users Edge Function (service role stays on the server). */
export default function UserFormScreen() {
  const styles = useStyles();
  const queryClient = useQueryClient();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { session } = useAuth();
  const profiles = useProfiles();
  const existing = id ? profiles.data?.find((p) => p.id === id) : undefined;
  const isSelf = !!existing && existing.id === session?.userId;
  const [error, setError] = useState<string | null>(null);

  const form = useForm<FormValues>({
    resolver: zodResolver(schemaFor(!!existing)),
    values: existing
      ? {
          username: existing.username,
          full_name: existing.full_name ?? '',
          contact_number: existing.contact_number ?? '',
          role: existing.role,
          email: existing.email,
          password: '',
        }
      : undefined,
    defaultValues: { username: '', full_name: '', contact_number: '', role: 'operator', email: '', password: '' },
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: qk.admin.profiles });

  const submit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      if (existing) {
        await api.updateUser({
          user_id: existing.id,
          username: v.username,
          full_name: v.full_name || null,
          contact_number: v.contact_number || null,
          role: v.role,
        });
      } else {
        await api.createUser({
          email: v.email,
          password: v.password,
          username: v.username,
          full_name: v.full_name || null,
          contact_number: v.contact_number || null,
          role: v.role,
        });
      }
      await refresh();
      router.back();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    }
  });

  const toggleActive = useMutation({
    mutationFn: (active: boolean) => api.setUserActive(existing!.id, active),
    onSuccess: () => refresh(),
    onError: (e) => Alert.alert('Could not update', e instanceof ApiError ? e.message : String(e)),
  });

  const confirmActive = (active: boolean) =>
    Alert.alert(
      active ? 'Activate this account?' : 'Deactivate this account?',
      active
        ? 'The user will be able to log in again.'
        : 'The user is logged out immediately and cannot log in until reactivated.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: active ? 'Activate' : 'Deactivate',
          style: active ? 'default' : 'destructive',
          onPress: () => toggleActive.mutate(active),
        },
      ],
    );

  const [newPassword, setNewPassword] = useState('');
  const resetPassword = useMutation({
    mutationFn: () => api.resetUserPassword(existing!.id, newPassword),
    onSuccess: () => {
      setNewPassword('');
      Alert.alert('Password changed', 'Share the new password with the user.');
    },
    onError: (e) => Alert.alert('Could not change password', e instanceof ApiError ? e.message : String(e)),
  });

  return (
    <Screen>
      <Text variant="title" accessibilityRole="header">
        {existing ? `Edit ${existing.username}` : 'New user'}
      </Text>
      {error ? <Banner tone="danger" icon="alert-circle-outline" message={error} /> : null}

      <Card style={styles.card}>
        {!existing ? (
          <>
            <Controller
              control={form.control}
              name="email"
              render={({ field, fieldState }) => (
                <TextField
                  label="Email"
                  value={field.value}
                  onChangeText={field.onChange}
                  error={fieldState.error?.message}
                  keyboardType="email-address"
                  autoCapitalize="none"
                />
              )}
            />
            <Controller
              control={form.control}
              name="password"
              render={({ field, fieldState }) => (
                <TextField
                  label="Temporary password"
                  value={field.value}
                  onChangeText={field.onChange}
                  error={fieldState.error?.message}
                  secureTextEntry
                  secureToggle={{ show: 'Show password', hide: 'Hide password' }}
                  hint="Share it with the user; they can change it with “Forgot password”."
                />
              )}
            />
          </>
        ) : (
          <Text color="textMuted">{existing.email}</Text>
        )}
        <Controller
          control={form.control}
          name="username"
          render={({ field, fieldState }) => (
            <TextField
              label="Username"
              value={field.value}
              onChangeText={field.onChange}
              error={fieldState.error?.message}
              autoCapitalize="none"
            />
          )}
        />
        <Controller
          control={form.control}
          name="full_name"
          render={({ field, fieldState }) => (
            <TextField
              label="Full name"
              value={field.value}
              onChangeText={field.onChange}
              error={fieldState.error?.message}
            />
          )}
        />
        <Controller
          control={form.control}
          name="contact_number"
          render={({ field, fieldState }) => (
            <TextField
              label="Contact number"
              value={field.value}
              onChangeText={field.onChange}
              error={fieldState.error?.message}
              keyboardType="phone-pad"
            />
          )}
        />
        <Controller
          control={form.control}
          name="role"
          render={({ field }) => (
            <ChoiceChips<Role>
              label="Role"
              options={[
                { value: 'operator', label: 'Operator' },
                { value: 'admin', label: 'Administrator' },
              ]}
              value={field.value}
              onChange={field.onChange}
            />
          )}
        />
        <Button
          label={existing ? 'Save changes' : 'Create user'}
          icon="content-save-outline"
          loading={form.formState.isSubmitting}
          onPress={() => void submit()}
        />
      </Card>

      {existing && !isSelf ? (
        <Card style={styles.card}>
          <SwitchRow
            label="Account active"
            hint="Deactivated users are signed out and cannot log in."
            value={existing.is_active}
            onChange={confirmActive}
            disabled={toggleActive.isPending}
          />
          <TextField
            label="New password"
            value={newPassword}
            onChangeText={setNewPassword}
            secureTextEntry
            secureToggle={{ show: 'Show password', hide: 'Hide password' }}
            error={newPassword.length > 0 && newPassword.length < 8 ? 'Use at least 8 characters' : undefined}
          />
          <Button
            label="Set new password"
            variant="secondary"
            icon="lock-reset"
            disabled={newPassword.length < 8}
            loading={resetPassword.isPending}
            onPress={() => resetPassword.mutate()}
          />
        </Card>
      ) : null}
    </Screen>
  );
}

const useStyles = makeStyles((t) => StyleSheet.create({ card: { gap: t.spacing.lg } }));

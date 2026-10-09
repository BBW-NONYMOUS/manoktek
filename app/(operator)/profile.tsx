import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';
import { z } from 'zod';

import { Avatar, Button, Card, Icon, Screen, Text, TextField } from '@/components';
import { api, ApiError, type ProfilePrefs } from '@/data';
import { qk } from '@/data/query-keys';
import { useAuth } from '@/features/auth/AuthProvider';
import { pickProfilePhoto, type PhotoSource } from '@/features/profile/avatar';
import { useT } from '@/i18n';
import { avatarUrl } from '@/lib/avatar';
import { makeStyles, useTheme } from '@/theme';

const schema = z.object({
  full_name: z.string().trim().max(80),
  contact_number: z
    .string()
    .trim()
    .refine((v) => v === '' || /^(\+63|0)9\d{9}$/.test(v.replace(/[\s-]/g, '')), 'PH mobile number, e.g. 09171234567'),
});

export default function ProfileScreen() {
  const t = useT();
  const styles = useStyles();
  const queryClient = useQueryClient();
  const { colors } = useTheme();
  const { profile } = useAuth();
  const [saved, setSaved] = useState(false);
  const photo = avatarUrl(profile?.avatar_path);

  const save = useMutation({
    mutationFn: (prefs: Partial<ProfilePrefs>) => api.updateMyProfile(prefs),
    onSuccess: (p) => queryClient.setQueriesData({ queryKey: qk.profile }, p),
    onError: (e) => Alert.alert(t('common.errorTitle'), e instanceof ApiError ? e.message : String(e)),
  });

  const showError = (e: unknown) =>
    Alert.alert(t('common.errorTitle'), e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));

  // Pick → crop square → shrink → upload. Resolves quietly when the user backs out.
  const changePhoto = useMutation({
    mutationFn: async (source: PhotoSource | 'remove') => {
      if (source === 'remove') return api.setMyAvatar(null);
      const picked = await pickProfilePhoto(source);
      if (picked.status === 'denied') throw new Error(t('profile.photo.cameraDenied'));
      if (picked.status === 'cancelled') return null;
      return api.setMyAvatar(picked.jpeg);
    },
    onSuccess: (p) => {
      if (p) queryClient.setQueriesData({ queryKey: qk.profile }, p);
    },
    onError: showError,
  });

  const choosePhoto = () =>
    Alert.alert(t('profile.photo.title'), undefined, [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('profile.photo.take'), onPress: () => changePhoto.mutate('camera') },
      { text: t('profile.photo.choose'), onPress: () => changePhoto.mutate('library') },
    ]);

  const removePhoto = () =>
    Alert.alert(t('profile.photo.removeConfirm'), undefined, [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('profile.photo.remove'), style: 'destructive', onPress: () => changePhoto.mutate('remove') },
    ]);

  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { full_name: profile?.full_name ?? '', contact_number: profile?.contact_number ?? '' },
  });

  useEffect(() => {
    if (!saved) return;
    const id = setTimeout(() => setSaved(false), 2500);
    return () => clearTimeout(id);
  }, [saved]);

  const submit = form.handleSubmit(async (v) => {
    await save.mutateAsync({ full_name: v.full_name || null, contact_number: v.contact_number || null });
    setSaved(true);
  });

  return (
    <Screen>
      <Card shape="section" style={styles.card}>
        <Pressable
          onPress={choosePhoto}
          disabled={changePhoto.isPending}
          accessibilityRole="button"
          accessibilityLabel={photo ? t('profile.photo.change') : t('profile.photo.add')}
          accessibilityState={{ busy: changePhoto.isPending }}
          style={({ pressed }) => [styles.avatar, pressed && styles.pressed]}
        >
          <Avatar name={profile?.full_name || profile?.username} photo={photo} size={96} />
          {changePhoto.isPending ? (
            <View style={styles.busy}>
              <ActivityIndicator color="#FFFFFF" />
            </View>
          ) : null}
          <View style={styles.badge}>
            <Icon name="camera" size={18} color={colors.onPrimary} />
          </View>
        </Pressable>
        <View style={styles.photoActions}>
          <Button
            label={
              changePhoto.isPending
                ? t('profile.photo.uploading')
                : photo
                  ? t('profile.photo.change')
                  : t('profile.photo.add')
            }
            variant="tonal"
            compact
            icon="image-edit-outline"
            disabled={changePhoto.isPending}
            onPress={choosePhoto}
          />
          {photo ? (
            <Button
              label={t('profile.photo.remove')}
              variant="secondary"
              compact
              icon="delete-outline"
              disabled={changePhoto.isPending}
              onPress={removePhoto}
            />
          ) : null}
        </View>
        <Text variant="heading" align="center">
          {profile?.username}
        </Text>
        <Text color="textMuted" align="center">
          {profile?.email} · {profile ? t(`profile.role.${profile.role}`) : ''}
        </Text>
        <Controller
          control={form.control}
          name="full_name"
          render={({ field, fieldState }) => (
            <TextField
              label={t('profile.name')}
              value={field.value}
              onChangeText={field.onChange}
              error={fieldState.error?.message}
              autoComplete="name"
            />
          )}
        />
        <Controller
          control={form.control}
          name="contact_number"
          render={({ field, fieldState }) => (
            <TextField
              label={t('profile.contact')}
              value={field.value}
              onChangeText={field.onChange}
              error={fieldState.error?.message}
              keyboardType="phone-pad"
              autoComplete="tel"
            />
          )}
        />
        <Button
          label={saved ? t('common.saved') : t('common.save')}
          icon={saved ? 'check' : 'content-save-outline'}
          loading={form.formState.isSubmitting}
          onPress={() => void submit()}
        />
      </Card>

      <Button
        label={t('menu.settings')}
        variant="outline"
        icon="cog-outline"
        onPress={() => router.push('/settings')}
      />
    </Screen>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    card: { gap: t.spacing.md },
    avatar: {
      alignSelf: 'center',
      borderRadius: 52,
      borderWidth: 3,
      borderColor: t.colors.border,
      padding: 2,
      backgroundColor: t.colors.paper,
    },
    pressed: { opacity: 0.85 },
    busy: {
      ...StyleSheet.absoluteFill,
      margin: 2,
      borderRadius: 48,
      backgroundColor: 'rgba(0, 0, 0, 0.45)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    badge: {
      position: 'absolute',
      right: -2,
      bottom: -2,
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: t.colors.primary,
      borderWidth: 2,
      borderColor: t.colors.paper,
      alignItems: 'center',
      justifyContent: 'center',
    },
    photoActions: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: t.spacing.sm },
  }),
);

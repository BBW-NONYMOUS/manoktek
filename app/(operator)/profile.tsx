import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Alert, StyleSheet, View } from 'react-native';
import { z } from 'zod';

import { Avatar, Button, Card, Screen, Text, TextField } from '@/components';
import { api, ApiError, type ProfilePrefs } from '@/data';
import { qk } from '@/data/query-keys';
import { useAuth } from '@/features/auth/AuthProvider';
import { useT } from '@/i18n';
import { makeStyles } from '@/theme';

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
  const { profile } = useAuth();
  const [saved, setSaved] = useState(false);

  const save = useMutation({
    mutationFn: (prefs: Partial<ProfilePrefs>) => api.updateMyProfile(prefs),
    onSuccess: (p) => queryClient.setQueriesData({ queryKey: qk.profile }, p),
    onError: (e) => Alert.alert(t('common.errorTitle'), e instanceof ApiError ? e.message : String(e)),
  });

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
        <View style={styles.avatar}>
          <Avatar name={profile?.full_name || profile?.username} size={96} />
        </View>
        <Text variant="heading" align="center">{profile?.username}</Text>
        <Text color="textMuted" align="center">
          {profile?.email} · {profile ? t(`profile.role.${profile.role}`) : ''}
        </Text>
        <Controller
          control={form.control}
          name="full_name"
          render={({ field, fieldState }) => (
            <TextField label={t('profile.name')} value={field.value} onChangeText={field.onChange} error={fieldState.error?.message} autoComplete="name" />
          )}
        />
        <Controller
          control={form.control}
          name="contact_number"
          render={({ field, fieldState }) => (
            <TextField label={t('profile.contact')} value={field.value} onChangeText={field.onChange} error={fieldState.error?.message} keyboardType="phone-pad" autoComplete="tel" />
          )}
        />
        <Button label={saved ? t('common.saved') : t('common.save')} icon={saved ? 'check' : 'content-save-outline'} loading={form.formState.isSubmitting} onPress={() => void submit()} />
      </Card>

      <Button label={t('menu.settings')} variant="outline" icon="cog-outline" onPress={() => router.push('/settings')} />
    </Screen>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    card: { gap: t.spacing.md },
    avatar: { alignSelf: 'center', borderRadius: 52, borderWidth: 3, borderColor: t.colors.border, padding: 2, backgroundColor: t.colors.paper },
  }),
);

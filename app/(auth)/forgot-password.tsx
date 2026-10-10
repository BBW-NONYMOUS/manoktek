import { zodResolver } from '@hookform/resolvers/zod';
import { router } from 'expo-router';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { StyleSheet, View } from 'react-native';
import { z } from 'zod';

import { Banner, Button, SheetLayout, Text, TextField } from '@/components';
import { api, ApiError } from '@/data';
import { useT } from '@/i18n';
import { fonts, makeStyles } from '@/theme';

/**
 * Password reset with an email code (no deep link needed, works on any
 * phone). The Supabase "Reset password" email template must include {{ .Token }}.
 */
const emailSchema = z.object({ email: z.string().trim().min(1, 'validation.required').email('validation.email') });
const resetSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^(?:\d{6}|\d{8})$/, 'validation.code'),
  password: z.string().min(8, 'validation.passwordMin'),
});

export default function ForgotPasswordScreen() {
  const t = useT();
  const styles = useStyles();
  const [email, setEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const emailForm = useForm<z.infer<typeof emailSchema>>({
    resolver: zodResolver(emailSchema),
    defaultValues: { email: '' },
  });
  const resetForm = useForm<z.infer<typeof resetSchema>>({
    resolver: zodResolver(resetSchema),
    defaultValues: { code: '', password: '' },
  });

  const sendCode = emailForm.handleSubmit(async (v) => {
    setError(null);
    try {
      await api.sendPasswordResetCode(v.email);
      setEmail(v.email);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('common.errorTitle'));
    }
  });

  const reset = resetForm.handleSubmit(async (v) => {
    if (!email) return;
    setError(null);
    try {
      await api.resetPasswordWithCode(email, v.code, v.password);
      setDone(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('common.errorTitle'));
    }
  });

  return (
    <SheetLayout>
      <Text align="center" accessibilityRole="header" style={styles.title}>
        {t('auth.reset.title')}
      </Text>
      {error ? <Banner tone="danger" icon="alert-circle-outline" message={error} /> : null}

      {done ? (
        <View style={styles.card}>
          <Banner tone="info" icon="check-circle" message={t('auth.reset.done')} />
          <Button label={t('auth.reset.back')} variant="secondary" onPress={() => router.replace('/login')} />
        </View>
      ) : !email ? (
        <View style={styles.card}>
          <Text color="textMuted" align="center">
            {t('auth.reset.intro')}
          </Text>
          <Controller
            control={emailForm.control}
            name="email"
            render={({ field, fieldState }) => (
              <TextField
                label={t('auth.email')}
                value={field.value}
                onChangeText={field.onChange}
                onBlur={field.onBlur}
                error={fieldState.error ? t(fieldState.error.message ?? '') : undefined}
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
              />
            )}
          />
          <Button
            label={t('auth.reset.sendCode')}
            onPress={() => void sendCode()}
            loading={emailForm.formState.isSubmitting}
            icon="email-fast-outline"
          />
        </View>
      ) : (
        <View style={styles.card}>
          <Text color="textMuted" align="center">
            {t('auth.reset.codeSent', { email })}
          </Text>
          <Controller
            control={resetForm.control}
            name="code"
            render={({ field, fieldState }) => (
              <TextField
                label={t('auth.reset.code')}
                value={field.value}
                onChangeText={field.onChange}
                error={fieldState.error ? t(fieldState.error.message ?? '') : undefined}
                keyboardType="number-pad"
                maxLength={8}
                autoComplete="one-time-code"
                textContentType="oneTimeCode"
              />
            )}
          />
          <Controller
            control={resetForm.control}
            name="password"
            render={({ field, fieldState }) => (
              <TextField
                label={t('auth.reset.newPassword')}
                value={field.value}
                onChangeText={field.onChange}
                error={fieldState.error ? t(fieldState.error.message ?? '') : undefined}
                secureTextEntry
                secureToggle={{ show: t('auth.showPassword'), hide: t('auth.hidePassword') }}
                autoComplete="new-password"
              />
            )}
          />
          <Button
            label={t('auth.reset.submit')}
            onPress={() => void reset()}
            loading={resetForm.formState.isSubmitting}
            icon="lock-reset"
          />
        </View>
      )}

      {!done ? <Button label={t('auth.reset.back')} variant="ghost" onPress={() => router.back()} /> : null}
    </SheetLayout>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    title: { fontFamily: fonts.uiMedium, fontSize: 25, lineHeight: 32 },
    card: { gap: t.spacing.xl, paddingHorizontal: t.spacing.md },
  }),
);

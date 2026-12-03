import { zodResolver } from '@hookform/resolvers/zod';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { KeyboardAvoidingView, Platform, StyleSheet, View } from 'react-native';
import { z } from 'zod';

import { Banner, Button, SheetLayout, Text, TextField } from '@/components';
import { api, ApiError } from '@/data';
import { useAuth } from '@/features/auth/AuthProvider';
import { useT } from '@/i18n';
import { fonts, makeStyles } from '@/theme';

/**
 * Confirm a new account with the code from the signup email. Unlike the
 * email's link, this works when the email is opened on a computer or in
 * Expo Go. The Supabase "Confirm signup" template must include {{ .Token }}.
 */
const schema = z.object({
  email: z.string().trim().min(1, 'validation.required').email('validation.email'),
  code: z
    .string()
    .trim()
    .regex(/^(?:\d{6}|\d{8})$/, 'validation.code'),
});
type FormValues = z.infer<typeof schema>;

export default function VerifyEmailScreen() {
  const t = useT();
  const styles = useStyles();
  const { verifyEmail } = useAuth();
  const params = useLocalSearchParams<{ email?: string }>();
  const [error, setError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const [resending, setResending] = useState(false);

  const { control, handleSubmit, formState, getValues, trigger } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { email: params.email ?? '', code: '' },
  });

  const submit = handleSubmit(async (v) => {
    setError(null);
    setResent(false);
    try {
      // On success the session changes and the root navigator opens the dashboard.
      await verifyEmail(v.email, v.code);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('common.errorTitle'));
    }
  });

  const resend = async () => {
    if (!(await trigger('email'))) return;
    setError(null);
    setResent(false);
    setResending(true);
    try {
      await api.resendSignupConfirmation(getValues('email'));
      setResent(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('common.errorTitle'));
    } finally {
      setResending(false);
    }
  };

  const err = (m?: string) => (m ? t(m) : undefined);

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <SheetLayout>
        <Text align="center" accessibilityRole="header" style={styles.title}>
          {t('signup.verify.title')}
        </Text>
        {error ? <Banner tone="danger" icon="alert-circle-outline" message={error} /> : null}
        {resent ? <Banner tone="info" icon="email-fast-outline" message={t('signup.verify.resent')} /> : null}

        <View style={styles.card}>
          <Text color="textMuted" align="center">
            {t('signup.verify.intro')}
          </Text>
          <Controller
            control={control}
            name="email"
            render={({ field, fieldState }) => (
              <TextField
                label={t('auth.email')}
                value={field.value}
                onChangeText={field.onChange}
                onBlur={field.onBlur}
                error={err(fieldState.error?.message)}
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
              />
            )}
          />
          <Controller
            control={control}
            name="code"
            render={({ field, fieldState }) => (
              <TextField
                label={t('auth.reset.code')}
                value={field.value}
                onChangeText={field.onChange}
                onBlur={field.onBlur}
                error={err(fieldState.error?.message)}
                keyboardType="number-pad"
                maxLength={8}
                autoComplete="one-time-code"
                textContentType="oneTimeCode"
                returnKeyType="go"
                onSubmitEditing={() => void submit()}
              />
            )}
          />
          <Button
            label={t('signup.verify.submit')}
            icon="email-check-outline"
            loading={formState.isSubmitting}
            disabled={resending}
            onPress={() => void submit()}
          />
          <Button
            label={t('signup.verify.resend')}
            variant="secondary"
            icon="email-sync-outline"
            loading={resending}
            disabled={formState.isSubmitting}
            onPress={() => void resend()}
          />
        </View>

        <Button label={t('auth.reset.back')} variant="ghost" onPress={() => router.replace('/login')} />
      </SheetLayout>
    </KeyboardAvoidingView>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    flex: { flex: 1 },
    title: { fontFamily: fonts.uiMedium, fontSize: 25, lineHeight: 32 },
    card: { gap: t.spacing.xl, paddingHorizontal: t.spacing.md },
  }),
);

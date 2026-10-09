import { zodResolver } from '@hookform/resolvers/zod';
import { router } from 'expo-router';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, View } from 'react-native';
import { z } from 'zod';

import { Banner, Button, SheetLayout, Text, TextField } from '@/components';
import { api, ApiError } from '@/data';
import { useAuth } from '@/features/auth/AuthProvider';
import { useT } from '@/i18n';
import { fonts, makeStyles } from '@/theme';

const schema = z.object({
  username: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._]{3,40}$/, 'validation.username'),
  email: z.string().trim().min(1, 'validation.required').email('validation.email'),
  contact: z
    .string()
    .trim()
    .refine((v) => v === '' || /^(\+63|0)9\d{9}$/.test(v.replace(/[\s-]/g, '')), 'validation.phone'),
  password: z.string().min(8, 'validation.passwordMin'),
});
type FormValues = z.infer<typeof schema>;

/**
 * Figma "Sign Up": username, email, contact number, password. A new account
 * is always an Operator; an administrator assigns its sensors afterwards.
 */
export default function SignUpScreen() {
  const t = useT();
  const styles = useStyles();
  const { signUp } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [confirmationSent, setConfirmationSent] = useState(false);

  const { control, handleSubmit, formState, setFocus } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { username: '', email: '', contact: '', password: '' },
  });

  const submit = handleSubmit(async (v) => {
    setError(null);
    setConfirmationSent(false);
    try {
      await signUp({
        username: v.username,
        email: v.email,
        contact_number: v.contact ? v.contact.replace(/[\s-]/g, '') : null,
        password: v.password,
      });
      if (!(await api.getSession())) setConfirmationSent(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('common.errorTitle'));
    }
  });

  const err = (m?: string) => (m ? t(m) : undefined);

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <SheetLayout>
        <Text align="center" accessibilityRole="header" style={styles.title}>
          {t('signup.title')}
        </Text>
        {error ? <Banner tone="danger" icon="alert-circle-outline" message={error} /> : null}
        {confirmationSent ? <Banner tone="info" icon="email-outline" message={t('signup.confirmEmail')} /> : null}

        <View style={styles.fields}>
          <Controller
            control={control}
            name="username"
            render={({ field, fieldState }) => (
              <TextField
                label={t('signup.username')}
                hideLabel
                trailingIcon="account-circle-outline"
                value={field.value}
                onChangeText={field.onChange}
                onBlur={field.onBlur}
                error={err(fieldState.error?.message)}
                autoCapitalize="none"
                autoComplete="username-new"
                returnKeyType="next"
                onSubmitEditing={() => setFocus('email')}
                ref={field.ref}
              />
            )}
          />
          <Controller
            control={control}
            name="email"
            render={({ field, fieldState }) => (
              <TextField
                label={t('signup.email')}
                hideLabel
                trailingIcon="at"
                value={field.value}
                onChangeText={field.onChange}
                onBlur={field.onBlur}
                error={err(fieldState.error?.message)}
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
                returnKeyType="next"
                onSubmitEditing={() => setFocus('contact')}
                ref={field.ref}
              />
            )}
          />
          <Controller
            control={control}
            name="contact"
            render={({ field, fieldState }) => (
              <TextField
                label={t('signup.contact')}
                hideLabel
                trailingIcon="phone-log"
                value={field.value}
                onChangeText={field.onChange}
                onBlur={field.onBlur}
                error={err(fieldState.error?.message)}
                keyboardType="phone-pad"
                autoComplete="tel"
                returnKeyType="next"
                onSubmitEditing={() => setFocus('password')}
                ref={field.ref}
              />
            )}
          />
          <Controller
            control={control}
            name="password"
            render={({ field, fieldState }) => (
              <TextField
                label={t('signup.password')}
                hideLabel
                trailingIcon="lock-outline"
                value={field.value}
                onChangeText={field.onChange}
                onBlur={field.onBlur}
                error={err(fieldState.error?.message)}
                secureTextEntry
                secureToggle={{ show: t('auth.showPassword'), hide: t('auth.hidePassword') }}
                autoComplete="new-password"
                returnKeyType="go"
                onSubmitEditing={() => void submit()}
                ref={field.ref}
              />
            )}
          />
        </View>

        <Button
          label={formState.isSubmitting ? t('signup.submitting') : t('signup.submit')}
          loading={formState.isSubmitting}
          onPress={() => void submit()}
        />

        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/login'))}
          accessibilityRole="link"
          hitSlop={8}
          style={styles.linkHit}
        >
          <Text variant="label" align="center">
            {t('signup.haveAccount')}{' '}
            <Text variant="label" color="link" style={styles.underline}>
              {t('signup.logIn')}
            </Text>
          </Text>
        </Pressable>
      </SheetLayout>
    </KeyboardAvoidingView>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    flex: { flex: 1 },
    title: {
      fontFamily: fonts.uiMedium,
      fontSize: 25,
      lineHeight: 32,
      textShadowColor: 'rgba(0, 0, 0, 0.25)',
      textShadowOffset: { width: 0, height: 4 },
      textShadowRadius: 4,
    },
    fields: {
      gap: t.spacing.xxl,
      paddingHorizontal: t.spacing.md,
      marginTop: t.spacing.sm,
      marginBottom: t.spacing.lg,
    },
    linkHit: { minHeight: 40, justifyContent: 'center' },
    underline: { textDecorationLine: 'underline' },
  }),
);

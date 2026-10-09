import { zodResolver } from '@hookform/resolvers/zod';
import { Link, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Alert, KeyboardAvoidingView, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { z } from 'zod';

import { Avatar, Banner, Button, SheetLayout, Text, TextField } from '@/components';
import { ApiError } from '@/data';
import { useAuth } from '@/features/auth/AuthProvider';
import { googleAvailable, googleUnavailableMessageKey } from '@/features/auth/google';
import { useT } from '@/i18n';
import { usePreferences } from '@/store/preferences';
import { fonts, makeStyles } from '@/theme';

const schema = z.object({
  email: z.string().trim().min(1, 'validation.required').email('validation.email'),
  password: z.string().min(1, 'validation.required'),
});
type FormValues = z.infer<typeof schema>;

/**
 * Figma "Login" and "Login (Remembered)": when this phone remembers the last
 * account, it greets them by name and only asks for the password.
 */
export default function LoginScreen() {
  const t = useT();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { signIn, signInWithGoogle, notice } = useAuth();
  const remembered = usePreferences((s) => s.lastAccount);
  const [error, setError] = useState<string | null>(null);
  const [googleBusy, setGoogleBusy] = useState(false);

  const { control, handleSubmit, formState, setFocus, setValue } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { email: remembered?.email ?? '', password: '' },
  });

  useEffect(() => {
    setValue('email', remembered?.email ?? '');
  }, [remembered, setValue]);

  const submit = handleSubmit(async ({ email, password }) => {
    setError(null);
    try {
      await signIn(email, password);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('common.errorTitle'));
    }
  });

  const google = async () => {
    if (!googleAvailable) {
      Alert.alert(t('login.google'), t(googleUnavailableMessageKey));
      return;
    }
    setError(null);
    setGoogleBusy(true);
    try {
      await signInWithGoogle();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('login.googleFailed'));
    } finally {
      setGoogleBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <SheetLayout
        emblem={remembered ? <Avatar name={remembered.name} size={192} /> : 'logo'}
        footer={
          <View style={[styles.signUpBar, { paddingBottom: insets.bottom + 48 }]}>
            <Text variant="button" align="center">
              {t('login.noAccount')}{' '}
              <Text
                variant="button"
                style={styles.signUpLink}
                onPress={() => router.push('/sign-up')}
                accessibilityRole="link"
              >
                {t('login.signUp')}
              </Text>
            </Text>
          </View>
        }
      >
        {remembered ? (
          <Text variant="heading" align="center" accessibilityRole="header" style={styles.welcome}>
            {t('login.welcomeBack')}
            {'\n'}
            {remembered.name}
          </Text>
        ) : (
          <Text align="center" accessibilityRole="header" style={styles.title}>
            {t('login.title')}
          </Text>
        )}

        {notice ? <Banner tone="danger" icon="account-cancel-outline" message={notice} /> : null}
        {error ? <Banner tone="danger" icon="alert-circle-outline" message={error} /> : null}

        <View style={styles.fields}>
          {remembered ? null : (
            <Controller
              control={control}
              name="email"
              render={({ field, fieldState }) => (
                <TextField
                  label={t('auth.email')}
                  hideLabel
                  trailingIcon="account-circle-outline"
                  value={field.value}
                  onChangeText={field.onChange}
                  onBlur={field.onBlur}
                  error={fieldState.error ? t(fieldState.error.message ?? '') : undefined}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoComplete="email"
                  textContentType="username"
                  returnKeyType="next"
                  onSubmitEditing={() => setFocus('password')}
                  ref={field.ref}
                />
              )}
            />
          )}
          <Controller
            control={control}
            name="password"
            render={({ field, fieldState }) => (
              <TextField
                label={t('auth.password')}
                hideLabel
                trailingIcon="lock-outline"
                value={field.value}
                onChangeText={field.onChange}
                onBlur={field.onBlur}
                error={fieldState.error ? t(fieldState.error.message ?? '') : undefined}
                secureTextEntry
                secureToggle={{ show: t('auth.showPassword'), hide: t('auth.hidePassword') }}
                autoComplete="password"
                textContentType="password"
                returnKeyType="go"
                onSubmitEditing={() => void submit()}
                ref={field.ref}
              />
            )}
          />
        </View>

        <View style={styles.actions}>
          <Button
            label={formState.isSubmitting ? t('auth.signingIn') : t('auth.signIn')}
            variant="secondary"
            loading={formState.isSubmitting}
            onPress={() => void submit()}
          />
          <Button
            label={t('login.google')}
            variant="secondary"
            icon="google"
            loading={googleBusy}
            disabled={formState.isSubmitting}
            onPress={() => void google()}
          />
          <Link href="/forgot-password" asChild>
            <Pressable accessibilityRole="link" hitSlop={8} style={styles.linkHit}>
              <Text variant="label" color="link" style={styles.underline}>
                {t('auth.forgot')}
              </Text>
            </Pressable>
          </Link>
          {remembered ? (
            <Pressable
              onPress={() => usePreferences.getState().setLastAccount(null)}
              accessibilityRole="button"
              hitSlop={8}
              style={styles.linkHit}
            >
              <Text variant="label" color="link" style={styles.underline}>
                {t('login.notYou')}
              </Text>
            </Pressable>
          ) : null}
        </View>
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
    welcome: { fontFamily: fonts.uiSemiBold, fontSize: 20, lineHeight: 26 },
    fields: { gap: t.spacing.xxl, paddingHorizontal: t.spacing.md, marginTop: t.spacing.sm },
    actions: { alignItems: 'center', gap: t.spacing.lg, marginTop: t.spacing.md },
    linkHit: { minHeight: 32, justifyContent: 'center' },
    underline: { textDecorationLine: 'underline' },
    signUpBar: {
      backgroundColor: t.colors.surface,
      borderTopLeftRadius: t.radius.pill,
      borderTopRightRadius: t.radius.pill,
      paddingTop: 46,
      paddingHorizontal: t.spacing.lg,
    },
    signUpLink: { fontFamily: fonts.uiExtraBold, textDecorationLine: 'underline' },
  }),
);

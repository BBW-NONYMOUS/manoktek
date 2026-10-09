import { router } from 'expo-router';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, Logo, Text } from '@/components';
import { useT } from '@/i18n';
import { usePreferences } from '@/store/preferences';
import { elevation, fonts, makeStyles, useTheme } from '@/theme';

/** Figma "Get Started Page": orange screen, big white oval with the logo, white pill button. */
export default function WelcomeScreen() {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const ovalW = Math.min(380, width - 32);

  const start = () => {
    usePreferences.getState().setOnboarded(true);
    router.replace('/login');
  };

  return (
    <View style={styles.fill}>
      <View style={{ height: insets.top, backgroundColor: colors.paper }} />
      <View style={styles.center}>
        <View style={[styles.oval, { width: ovalW, height: ovalW * (350 / 380), borderRadius: ovalW }]}>
          <Logo width={ovalW * 1.35} />
        </View>
      </View>
      <View style={[styles.bottom, { paddingBottom: insets.bottom + 120 }]}>
        <Pressable
          onPress={start}
          accessibilityRole="button"
          accessibilityLabel={t('onboarding.getStarted')}
          style={({ pressed }) => [styles.button, pressed && styles.pressed]}
        >
          <Text style={styles.buttonText}>{t('onboarding.getStarted')}</Text>
          <Icon name="arrow-right" size={28} color={colors.accent} />
        </Pressable>
      </View>
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    fill: { flex: 1, backgroundColor: t.colors.brand },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: t.spacing.xxl },
    oval: {
      backgroundColor: '#FFFFFF',
      borderWidth: 1,
      borderColor: '#000000',
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
    },
    bottom: { alignItems: 'center' },
    button: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: t.spacing.sm,
      minHeight: 66,
      minWidth: 242,
      paddingHorizontal: t.spacing.xl,
      justifyContent: 'center',
      backgroundColor: t.colors.paper,
      borderRadius: t.radius.pill,
      ...elevation,
    },
    buttonText: { fontFamily: fonts.uiBold, fontSize: 25, lineHeight: 32, color: t.colors.accent },
    pressed: { opacity: 0.85 },
  }),
);

import Constants from 'expo-constants';
import { router } from 'expo-router';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, GlowBackground, Logo, Text } from '@/components';
import { useT } from '@/i18n';
import { makeStyles } from '@/theme';

const SECTIONS = ['monitoring', 'risk', 'data'] as const;

/** Figma "About this App": logo and the three feature blurbs on a soft peach glow. */
export default function AboutScreen() {
  const t = useT();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  return (
    <View style={styles.fill}>
      <GlowBackground />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 24 }]}
      >
        <Logo width={Math.min(350, width - 48)} style={styles.logo} />
        {SECTIONS.map((s) => (
          <View key={s} style={styles.section}>
            <Text style={styles.heading} accessibilityRole="header">
              {t(`onboarding.slides.${s}.title`)}
            </Text>
            <Text style={styles.body}>{t(`onboarding.slides.${s}.body`)}</Text>
          </View>
        ))}
        <Text variant="caption" color="textMuted">
          {t('about.version', { version: Constants.expoConfig?.version ?? '1.0.0' })}
        </Text>
        <View style={styles.returnRow}>
          <Button
            label={t('menu.returnBack')}
            variant="outline"
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
          />
        </View>
      </ScrollView>
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    fill: { flex: 1, backgroundColor: t.colors.background },
    content: { flexGrow: 1, paddingHorizontal: 38, gap: t.spacing.xl },
    logo: { alignSelf: 'center' },
    section: { gap: t.spacing.xs },
    heading: { fontFamily: t.typography.display.fontFamily, fontSize: 21, lineHeight: 27, color: t.colors.text },
    body: {
      fontFamily: t.typography.lead.fontFamily,
      fontSize: 16,
      lineHeight: 21,
      textAlign: 'justify',
      color: t.colors.text,
    },
    returnRow: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 'auto' },
  }),
);

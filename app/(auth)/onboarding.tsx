import { Redirect, router } from 'expo-router';
import { useRef, useState } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, Logo, Text } from '@/components';
import { useT } from '@/i18n';
import { usePreferences } from '@/store/preferences';
import { fonts, makeStyles, useTheme } from '@/theme';

const SLIDES = ['monitoring', 'risk', 'data'] as const;
type Slide = (typeof SLIDES)[number];

/** Figma "Info 1–3": three swipeable intro pages with Skip / Next and page dots. */
export default function OnboardingScreen() {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const onboarded = usePreferences((s) => s.onboarded);
  const list = useRef<FlatList<Slide>>(null);
  const [index, setIndex] = useState(0);

  if (onboarded) return <Redirect href="/login" />;

  const goTo = (i: number) => {
    list.current?.scrollToIndex({ index: i, animated: true });
    setIndex(i);
  };
  const finish = () => router.replace('/welcome');
  const next = () => (index < SLIDES.length - 1 ? goTo(index + 1) : finish());
  const onScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) =>
    setIndex(Math.round(e.nativeEvent.contentOffset.x / width));

  return (
    <View style={[styles.fill, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.topBar}>
        {index > 0 ? (
          <Pressable
            onPress={() => goTo(index - 1)}
            accessibilityRole="button"
            accessibilityLabel={t('onboarding.back')}
            hitSlop={12}
            style={styles.back}
          >
            <Icon name="arrow-left" size={26} color={colors.text} />
          </Pressable>
        ) : null}
      </View>

      <FlatList
        ref={list}
        data={SLIDES}
        keyExtractor={(s) => s}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onScrollEnd}
        getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
        renderItem={({ item }) => (
          <View style={[styles.slide, { width }]}>
            <Logo width={Math.min(width + 12, 440)} />
            <Text variant="display" align="center" accessibilityRole="header" style={styles.title}>
              {t(`onboarding.slides.${item}.title`)}
            </Text>
            <Text variant="lead" style={styles.body}>
              {t(`onboarding.slides.${item}.body`)}
            </Text>
          </View>
        )}
      />

      <View style={styles.nav}>
        <Pressable onPress={finish} accessibilityRole="button" hitSlop={12} style={styles.navButton}>
          <Text style={styles.navText}>{t('onboarding.skip')}</Text>
        </Pressable>
        <Pressable
          onPress={next}
          accessibilityRole="button"
          accessibilityLabel={t('onboarding.next')}
          hitSlop={12}
          style={[styles.navButton, styles.nextButton]}
        >
          <Text style={styles.navText}>{t('onboarding.next')}</Text>
          <Icon name="arrow-right" size={26} color={colors.accent} />
        </Pressable>
      </View>

      <View
        style={styles.dots}
        accessible
        accessibilityLabel={t('onboarding.step', { n: index + 1, total: SLIDES.length })}
      >
        {SLIDES.map((s, i) => (
          <View key={s} style={[styles.dot, { backgroundColor: i === index ? colors.accent : colors.toggle.off }]} />
        ))}
      </View>
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    fill: { flex: 1, backgroundColor: t.colors.background },
    topBar: { height: 56, justifyContent: 'center', paddingHorizontal: t.spacing.lg },
    back: { width: 48, height: 48, justifyContent: 'center' },
    slide: { alignItems: 'center', paddingTop: t.spacing.xl },
    title: { marginTop: t.spacing.xs, paddingHorizontal: t.spacing.lg },
    body: { textAlign: 'justify', marginTop: t.spacing.lg, paddingHorizontal: 28, maxWidth: 420 },
    nav: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: t.spacing.lg,
    },
    navButton: { minHeight: t.touchTarget, flexDirection: 'row', alignItems: 'center', gap: t.spacing.xs },
    nextButton: { justifyContent: 'flex-end' },
    navText: { fontFamily: fonts.sansBoldItalic, fontSize: 24, lineHeight: 32, color: t.colors.accent },
    dots: { flexDirection: 'row', justifyContent: 'center', gap: 12, paddingVertical: t.spacing.xl },
    dot: { width: 17, height: 17, borderRadius: 9 },
  }),
);

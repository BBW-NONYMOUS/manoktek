import { Image } from 'expo-image';
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type ViewProps } from 'react-native';

import { useT } from '@/i18n';
import { elevation, makeStyles, useTheme } from '@/theme';

import { Icon, type IconName } from './Icon';
import { Text } from './Text';

const LOGO = require('../../assets/images/manoktek-logo.png');
/** The Figma logo export is 612 × 408 (3:2) with transparent padding. */
const LOGO_RATIO = 1.5;

/** ManokTek logo with tagline. On dark backgrounds it sits on a light plate so the navy stays legible. */
export function Logo({ width, style }: { width: number; style?: ViewProps['style'] }) {
  const t = useT();
  const { scheme, radius } = useTheme();
  return (
    <View
      style={[
        { width, height: width / LOGO_RATIO },
        scheme === 'dark' && { backgroundColor: '#FFFFFF', borderRadius: radius.lg },
        style,
      ]}
      accessible
      accessibilityRole="image"
      accessibilityLabel={t('brand.logoA11y')}
    >
      <Image source={LOGO} style={styles.fill} contentFit="contain" />
    </View>
  );
}

/** First letters of the name ("Juan Dela Cruz" → "JD"). */
export function initials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

/** Round user picture: the profile photo, or the user's initials when there is none (or it cannot load). */
export function Avatar({
  name,
  size,
  photo,
}: {
  name: string | null | undefined;
  size: number;
  photo?: string | null;
}) {
  const { colors, typography } = useTheme();
  const [failed, setFailed] = useState<string | null>(null);
  if (photo && failed !== photo) {
    return (
      <Image
        source={{ uri: photo }}
        style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.surface }}
        contentFit="cover"
        transition={150}
        cachePolicy="disk"
        onError={() => setFailed(photo)}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
    );
  }
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: colors.surface,
        alignItems: 'center',
        justifyContent: 'center',
      }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Text style={{ fontFamily: typography.title.fontFamily, fontSize: size * 0.38, lineHeight: size * 0.48 }}>
        {initials(name)}
      </Text>
    </View>
  );
}

/**
 * The big Figma circle that overlaps the orange band: white disc with an
 * orange ring, holding either the logo or the user's avatar.
 */
export function Emblem({ size = 200, children }: { size?: number; children?: ReactNode }) {
  const s = useStyles();
  return (
    <View style={[s.emblem, { width: size, height: size, borderRadius: size / 2 }]}>
      {children ?? <Logo width={size * 1.34} />}
    </View>
  );
}

/** Small white square button on the orange band (menu ☰, return ↶). */
export function BandButton({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const s = useStyles();
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={({ pressed }) => [s.bandButton, pressed && s.pressed]}
    >
      <Icon name={icon} size={30} color={colors.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({ fill: { width: '100%', height: '100%' } });

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    emblem: {
      backgroundColor: t.scheme === 'dark' ? '#FFFFFF' : t.colors.paper,
      borderWidth: 3,
      borderColor: t.colors.border,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
    },
    bandButton: {
      width: 52,
      height: 44,
      borderRadius: 10,
      backgroundColor: t.colors.paper,
      alignItems: 'center',
      justifyContent: 'center',
      ...elevation,
    },
    pressed: { opacity: 0.8 },
  }),
);

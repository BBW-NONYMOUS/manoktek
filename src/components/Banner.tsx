import { Pressable, StyleSheet, View } from 'react-native';

import { makeStyles, useTheme } from '@/theme';

import { Icon, type IconName } from './Icon';
import { Text } from './Text';

interface BannerProps {
  tone: 'offline' | 'warning' | 'info' | 'danger';
  icon: IconName;
  message: string;
  /** Makes the strip a button (e.g. "tap to review") */
  onPress?: () => void;
}

/** Thin status strip: "Offline — last updated 14:32", "Live updates paused"… */
export function Banner({ tone, icon, message, onPress }: BannerProps) {
  const styles = useStyles();
  const { colors } = useTheme();
  const c =
    tone === 'offline'
      ? colors.status.offline
      : tone === 'warning'
        ? colors.risk.moderate
        : tone === 'danger'
          ? colors.risk.high
          : colors.status.syncing;
  const content = (
    <>
      <Icon name={icon} size={20} color={c.fg} />
      <Text variant="label" color={c.fg} style={styles.flex}>
        {message}
      </Text>
      {onPress ? <Icon name="chevron-right" size={20} color={c.fg} /> : null}
    </>
  );
  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        style={[styles.banner, { backgroundColor: c.bg }]}
        accessibilityRole="button"
        accessibilityLabel={message}
      >
        {content}
      </Pressable>
    );
  }
  return (
    <View
      style={[styles.banner, { backgroundColor: c.bg }]}
      accessible
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
    >
      {content}
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    banner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: t.spacing.sm,
      paddingHorizontal: t.spacing.md,
      paddingVertical: t.spacing.sm + 2,
      borderRadius: t.radius.md,
    },
    flex: { flex: 1 },
  }),
);

import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { makeStyles, useTheme } from '@/theme';

import { Icon, type IconName } from './Icon';
import { Text } from './Text';

interface ListRowProps {
  title: string;
  subtitle?: string;
  icon?: IconName;
  iconColor?: string;
  right?: ReactNode;
  onPress?: () => void;
  accessibilityHint?: string;
  destructive?: boolean;
}

/** Settings-style row (≥ 56dp tall). */
export function ListRow({
  title,
  subtitle,
  icon,
  iconColor,
  right,
  onPress,
  accessibilityHint,
  destructive,
}: ListRowProps) {
  const styles = useStyles();
  const { colors } = useTheme();
  const fg = destructive ? colors.risk.high.fg : colors.text;
  const content = (
    <>
      {icon ? (
        <View style={styles.icon}>
          <Icon name={icon} size={22} color={iconColor ?? (destructive ? fg : colors.primary)} />
        </View>
      ) : null}
      <View style={styles.text}>
        <Text variant="bodyStrong" color={fg}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="caption" color="textMuted">
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ?? (onPress ? <Icon name="chevron-right" size={22} color={colors.textMuted} /> : null)}
    </>
  );

  if (!onPress) {
    return (
      <View style={styles.row} accessible accessibilityLabel={subtitle ? `${title}. ${subtitle}` : title}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={subtitle ? `${title}. ${subtitle}` : title}
      accessibilityHint={accessibilityHint}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      {content}
    </Pressable>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    row: {
      minHeight: 56,
      flexDirection: 'row',
      alignItems: 'center',
      gap: t.spacing.md,
      paddingHorizontal: t.spacing.lg,
      paddingVertical: t.spacing.sm,
      backgroundColor: t.colors.surface,
    },
    pressed: { backgroundColor: t.colors.surfaceMuted },
    icon: { width: 28, alignItems: 'center' },
    text: { flex: 1, gap: 2 },
  }),
);

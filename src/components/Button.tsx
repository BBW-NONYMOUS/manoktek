import { ActivityIndicator, Pressable, StyleSheet, View, type PressableProps } from 'react-native';

import { elevation, fonts, makeStyles, useTheme } from '@/theme';

import { Icon, type IconName } from './Icon';
import { Text } from './Text';

/**
 * Figma button styles:
 *   primary   — orange fill, dashed outline (Sign Up)
 *   secondary — white, 2px black outline, drop shadow (Login, Sign in to Google)
 *   outline   — white, thin orange outline (Return on About / Help)
 *   tonal     — peach, thin orange outline (Return on Settings)
 *   ghost     — text only
 *   danger    — red fill
 */
type Variant = 'primary' | 'secondary' | 'outline' | 'tonal' | 'ghost' | 'danger';

export interface ButtonProps extends Omit<PressableProps, 'children' | 'style'> {
  label: string;
  variant?: Variant;
  icon?: IconName;
  loading?: boolean;
  fullWidth?: boolean;
  compact?: boolean;
}

/** Height ≥ 48dp for wet or gloved fingers. */
export function Button({
  label,
  variant = 'primary',
  icon,
  loading,
  disabled,
  fullWidth,
  compact,
  ...rest
}: ButtonProps) {
  const styles = useStyles();
  const { colors } = useTheme();
  const fg =
    variant === 'ghost'
      ? colors.link
      : variant === 'danger'
        ? colors.risk.high.onSolid
        : variant === 'primary'
          ? colors.onPrimary
          : colors.text;
  const inactive = disabled || loading;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      disabled={inactive}
      hitSlop={compact ? 8 : 0}
      style={({ pressed }) => [
        styles.base,
        styles[variant],
        compact && styles.compact,
        fullWidth && styles.fullWidth,
        pressed && styles.pressed,
        inactive && styles.disabled,
      ]}
      {...rest}
    >
      <View style={styles.row}>
        {loading ? (
          <ActivityIndicator color={fg} />
        ) : icon ? (
          <Icon name={icon} size={compact ? 20 : 24} color={fg} />
        ) : null}
        <Text
          variant={compact ? 'bodyStrong' : 'button'}
          color={fg}
          style={
            variant === 'primary' || variant === 'secondary'
              ? styles.shadowText
              : !compact && !icon && (variant === 'outline' || variant === 'tonal')
                ? styles.returnText
                : null
          }
        >
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    base: {
      minHeight: 50,
      minWidth: 205,
      paddingHorizontal: t.spacing.xl,
      borderRadius: t.radius.lg,
      alignItems: 'center',
      justifyContent: 'center',
      alignSelf: 'center',
    },
    compact: { minHeight: t.touchTarget, minWidth: 0, paddingHorizontal: t.spacing.lg, alignSelf: 'flex-start' },
    fullWidth: { alignSelf: 'stretch' },
    row: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.md },
    primary: {
      backgroundColor: t.colors.primary,
      borderWidth: 1,
      borderStyle: 'dashed',
      borderColor: t.colors.toggle.outline,
      ...elevation,
    },
    secondary: {
      backgroundColor: t.colors.paper,
      borderWidth: 2,
      borderColor: t.colors.text,
      ...elevation,
    },
    outline: {
      backgroundColor: t.colors.paper,
      borderWidth: 1,
      borderColor: t.colors.border,
      borderRadius: t.radius.md,
      minWidth: 120,
    },
    tonal: {
      backgroundColor: t.colors.surface,
      borderWidth: 1,
      borderColor: t.colors.border,
      borderRadius: t.radius.md,
      minWidth: 120,
    },
    ghost: { backgroundColor: 'transparent', minWidth: 0 },
    danger: {
      backgroundColor: t.colors.risk.high.solid,
      borderWidth: 2,
      borderColor: t.colors.toggle.outline,
      ...elevation,
    },
    pressed: { opacity: 0.85, transform: [{ scale: 0.98 }] },
    disabled: { opacity: 0.5 },
    returnText: { fontFamily: fonts.ui, fontSize: 24, lineHeight: 30 },
    shadowText: {
      textShadowColor: 'rgba(0, 0, 0, 0.25)',
      textShadowOffset: { width: 0, height: 4 },
      textShadowRadius: 4,
    },
  }),
);

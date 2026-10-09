import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { elevation, makeStyles, useTheme } from '@/theme';

interface PillSwitchProps {
  value: boolean;
  onChange: (next: boolean) => void;
  accessibilityLabel: string;
  accessibilityHint?: string;
  disabled?: boolean;
  busy?: boolean;
}

/**
 * The Figma two-segment toggle: a pill split in two. ON lights the right
 * half green and raises it; OFF raises the left half. The touch area is
 * padded to 48dp.
 */
export function PillSwitch({ value, onChange, accessibilityLabel, accessibilityHint, disabled, busy }: PillSwitchProps) {
  const styles = useStyles();
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ checked: value, disabled: !!disabled, busy: !!busy }}
      disabled={disabled}
      onPress={() => onChange(!value)}
      hitSlop={9}
      style={({ pressed }) => [styles.wrap, disabled && styles.disabled, pressed && styles.pressed]}
    >
      <View style={[styles.half, styles.left, value ? styles.offHalf : styles.raised]} />
      <View style={[styles.half, styles.right, value ? [styles.raised, { backgroundColor: colors.toggle.on }] : styles.offHalf]}>
        {busy ? <ActivityIndicator size="small" color={colors.text} /> : null}
      </View>
    </Pressable>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    wrap: { flexDirection: 'row', width: 80, height: 30 },
    half: { width: 40, height: 30, borderWidth: 1, borderColor: t.colors.toggle.outline, alignItems: 'center', justifyContent: 'center' },
    left: { borderTopLeftRadius: 20, borderBottomLeftRadius: 20 },
    right: { borderTopRightRadius: 20, borderBottomRightRadius: 20, marginLeft: -1 },
    offHalf: { backgroundColor: t.colors.toggle.off },
    raised: { backgroundColor: t.colors.toggle.knob, ...elevation, zIndex: 1 },
    disabled: { opacity: 0.45 },
    pressed: { opacity: 0.85 },
  }),
);

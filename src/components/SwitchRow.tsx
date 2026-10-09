import { StyleSheet, View } from 'react-native';

import { makeStyles } from '@/theme';

import { PillSwitch } from './PillSwitch';
import { Text } from './Text';

interface SwitchRowProps {
  label: string;
  hint?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  /** Large Figma settings row (Open Sans) instead of a compact form row */
  large?: boolean;
}

export function SwitchRow({ label, hint, value, onChange, disabled, large }: SwitchRowProps) {
  const styles = useStyles();
  return (
    <View style={styles.row}>
      <View style={styles.text}>
        <Text variant={large ? 'row' : 'bodyStrong'}>{label}</Text>
        {hint ? (
          <Text variant="caption" color="textMuted">
            {hint}
          </Text>
        ) : null}
      </View>
      <PillSwitch
        value={value}
        onChange={onChange}
        disabled={disabled}
        accessibilityLabel={label}
        accessibilityHint={hint}
      />
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    row: {
      minHeight: t.touchTarget,
      flexDirection: 'row',
      alignItems: 'center',
      gap: t.spacing.md,
      paddingVertical: t.spacing.xxs,
    },
    text: { flex: 1, gap: 2 },
  }),
);

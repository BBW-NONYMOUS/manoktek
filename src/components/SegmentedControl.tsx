import { Pressable, StyleSheet, View } from 'react-native';

import { elevation, makeStyles } from '@/theme';

import { Text } from './Text';

interface SegmentedControlProps<T extends string> {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  accessibilityLabel: string;
}

/** Figma Recent / Week / Month / Year switcher: peach pill track, white pill for the selected item. */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
}: SegmentedControlProps<T>) {
  const styles = useStyles();
  return (
    <View style={styles.wrap} accessibilityRole="tablist" accessibilityLabel={accessibilityLabel}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={o.label}
            hitSlop={{ top: 6, bottom: 6 }}
            style={[styles.segment, active && styles.active]}
          >
            <Text variant="label" numberOfLines={2} align="center">
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    wrap: {
      flexDirection: 'row',
      backgroundColor: t.colors.surface,
      borderRadius: t.radius.lg,
      padding: 5,
      gap: t.spacing.xs,
    },
    segment: {
      flex: 1,
      minHeight: 36,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: t.radius.lg,
      paddingHorizontal: t.spacing.xs,
    },
    active: { backgroundColor: t.colors.paper, ...elevation, shadowOpacity: 0.12, elevation: 2 },
  }),
);

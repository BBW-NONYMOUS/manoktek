import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { useT } from '@/i18n';
import type { RiskLevel } from '@/shared/risk';
import { makeStyles, useTheme } from '@/theme';

import { Icon } from './Icon';
import { RISK_ICON } from './icons';
import { Text } from './Text';

export interface NodeOption {
  id: string;
  label: string;
  level: RiskLevel | null;
  offline?: boolean;
}

interface NodeSelectorProps {
  options: NodeOption[];
  selected: string;
  onSelect: (id: string) => void;
  /** Accessible name for the group, e.g. "Sensor sections" */
  label: string;
}

/**
 * Front / Middle / Rear picker with a compact per-node risk summary
 * (icon + color) so the farmer sees WHERE the problem is at a glance.
 */
export function NodeSelector({ options, selected, onSelect, label }: NodeSelectorProps) {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();

  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {options.map((o) => {
          const active = o.id === selected;
          const key = o.level ?? 'unknown';
          const c = colors.risk[key];
          return (
            <Pressable
              key={o.id}
              onPress={() => onSelect(o.id)}
              accessibilityRole="radio"
              accessibilityState={{ selected: active, checked: active }}
              accessibilityLabel={`${o.label}. ${t(`risk.badge.${key}`)}${o.offline ? `. ${t('status.offline')}` : ''}`}
              style={({ pressed }) => [styles.pill, active && styles.active, pressed && styles.pressed]}
            >
              {/* icon sits on its own light disc so it stays visible on the selected (green) pill */}
              <View style={[styles.dot, { backgroundColor: o.offline ? colors.surfaceMuted : c.bg }]}>
                <Icon
                  name={o.offline ? 'wifi-off' : RISK_ICON[key]}
                  size={18}
                  color={o.offline ? colors.textMuted : c.fg}
                />
              </View>
              <Text variant="bodyStrong" color={active ? colors.onPrimary : 'text'}>
                {o.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    row: { gap: t.spacing.sm, paddingVertical: t.spacing.xxs },
    pill: {
      minHeight: t.touchTarget,
      flexDirection: 'row',
      alignItems: 'center',
      gap: t.spacing.sm,
      paddingHorizontal: t.spacing.lg,
      borderRadius: t.radius.pill,
      backgroundColor: t.colors.surface,
      borderWidth: 1.5,
      borderColor: t.colors.border,
    },
    active: { backgroundColor: t.colors.primary, borderColor: t.colors.primary },
    dot: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
    pressed: { opacity: 0.85 },
  }),
);

import { StyleSheet, View } from 'react-native';

import { makeStyles, useTheme } from '@/theme';

import { Button } from './Button';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

interface EmptyStateProps {
  icon?: IconName;
  title: string;
  message?: string;
  actionLabel?: string;
  onAction?: () => void;
  tone?: 'neutral' | 'error';
}

/** Empty and error states: never leave the farmer looking at a blank screen. */
export function EmptyState({
  icon = 'inbox-outline',
  title,
  message,
  actionLabel,
  onAction,
  tone = 'neutral',
}: EmptyStateProps) {
  const styles = useStyles();
  const { colors } = useTheme();
  const iconColor = tone === 'error' ? colors.risk.high.fg : colors.textMuted;
  return (
    <View style={styles.wrap} accessible={!onAction} accessibilityLabel={`${title}. ${message ?? ''}`}>
      <View style={[styles.circle, { backgroundColor: tone === 'error' ? colors.risk.high.bg : colors.surfaceMuted }]}>
        <Icon name={icon} size={36} color={iconColor} />
      </View>
      <Text variant="heading" align="center">
        {title}
      </Text>
      {message ? (
        <Text color="textMuted" align="center">
          {message}
        </Text>
      ) : null}
      {actionLabel && onAction ? (
        <Button label={actionLabel} onPress={onAction} variant="secondary" icon="refresh" />
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    wrap: { alignItems: 'center', justifyContent: 'center', gap: t.spacing.md, padding: t.spacing.xl },
    circle: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center' },
  }),
);

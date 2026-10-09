import { StyleSheet, View } from 'react-native';

import { useT } from '@/i18n';
import { makeStyles, useTheme } from '@/theme';

import { Icon, type IconName } from './Icon';
import { Text } from './Text';

export type DeviceHealth = 'online' | 'offline' | 'fault' | 'syncing' | 'syncFailed';

const ICON: Record<DeviceHealth, IconName> = {
  online: 'wifi',
  offline: 'wifi-off',
  fault: 'alert-circle-outline',
  syncing: 'cloud-sync-outline',
  syncFailed: 'cloud-alert',
};

/** Online / Offline / Sensor problem / Syncing / Upload failed. */
export function StatusChip({ status }: { status: DeviceHealth }) {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const tone =
    status === 'online'
      ? colors.status.online
      : status === 'offline'
        ? colors.status.offline
        : status === 'syncing'
          ? colors.status.syncing
          : colors.status.fault;
  const label = t(`status.${status}`);

  return (
    <View
      style={[styles.chip, { backgroundColor: tone.bg }]}
      accessible
      accessibilityLabel={t('status.a11y', { status: label })}
    >
      <Icon name={ICON[status]} size={16} color={tone.fg} />
      <Text variant="label" color={tone.fg}>
        {label}
      </Text>
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      gap: t.spacing.xs,
      paddingHorizontal: t.spacing.sm + 2,
      paddingVertical: t.spacing.xs,
      borderRadius: t.radius.pill,
    },
  }),
);

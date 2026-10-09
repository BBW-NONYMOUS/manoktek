import { router, type Href } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { ListRow, Screen, type IconName } from '@/components';
import { useT } from '@/i18n';
import { makeStyles } from '@/theme';

interface Item {
  title: string;
  icon: IconName;
  href: Href;
}

/** Administrator tools, opened from "Admin tools" in the side menu. */
export default function AdminHubScreen() {
  const t = useT();
  const styles = useStyles();

  const items: Item[] = [
    { title: t('more.users'), icon: 'account-group-outline', href: '/users' },
    { title: t('more.devices'), icon: 'barn', href: '/devices' },
    { title: t('more.thresholds'), icon: 'tune-variant', href: '/thresholds' },
    { title: t('more.calibration'), icon: 'ruler-square-compass', href: '/calibration' },
    { title: t('more.alertSettings'), icon: 'bell-cog-outline', href: '/alert-settings' },
    { title: t('more.systemHistory'), icon: 'history', href: '/logs' },
    { title: t('more.eventLog'), icon: 'format-list-bulleted', href: '/events' },
  ];

  return (
    <Screen>
      <View style={styles.list}>
        {items.map((i) => (
          <ListRow key={i.title} title={i.title} icon={i.icon} onPress={() => router.push(i.href)} />
        ))}
      </View>
    </Screen>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    list: {
      borderRadius: t.radius.xl,
      overflow: 'hidden',
      borderWidth: 1,
      borderColor: t.colors.border,
      gap: 1,
      backgroundColor: t.colors.border,
    },
  }),
);

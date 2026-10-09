import { router, type Href } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { Banner } from '@/components';
import { useT } from '@/i18n';
import { formatTime } from '@/lib/format';
import { useSyncStatus } from '@/offline/status';
import { useConnection } from '@/store/connection';
import { makeStyles } from '@/theme';

/**
 * Offline / sync state strip: "No internet — showing data from 14:32",
 * "3 changes waiting to sync", and "2 changes were not synced — tap to review".
 */
export function SyncBanner({ fallbackTime }: { fallbackTime?: number }) {
  const t = useT();
  const styles = useStyles();
  const online = useConnection((s) => s.online);
  const { pending, issues, lastSyncAt } = useSyncStatus();

  const since = lastSyncAt ?? (fallbackTime ? new Date(fallbackTime).toISOString() : null);
  const banners = [
    issues > 0 ? (
      <Banner
        key="issues"
        tone="danger"
        icon="sync-alert"
        message={t('sync.issues', { count: issues })}
        onPress={() => router.push('/sync-issues' as Href)}
      />
    ) : null,
    !online ? (
      <Banner
        key="offline"
        tone="offline"
        icon="cloud-off-outline"
        message={t('offline.phone', { time: formatTime(since) })}
      />
    ) : null,
    pending > 0 ? (
      <Banner key="pending" tone="info" icon="cloud-upload-outline" message={t('sync.pending', { count: pending })} />
    ) : null,
  ].filter(Boolean);

  if (banners.length === 0) return null;
  return <View style={styles.stack}>{banners}</View>;
}

const useStyles = makeStyles((t) => StyleSheet.create({ stack: { gap: t.spacing.xs } }));

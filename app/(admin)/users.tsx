import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { Button, EmptyState, ListRow, ListSkeleton, Screen, Text } from '@/components';
import { useProfiles } from '@/features/admin/hooks';
import { useT } from '@/i18n';
import { makeStyles, useTheme } from '@/theme';

export default function UsersScreen() {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const profiles = useProfiles();

  return (
    <Screen onRefresh={() => void profiles.refetch()} refreshing={profiles.isRefetching}>
      <Button label="Add user" icon="account-plus-outline" onPress={() => router.push('/user-form')} />
      {profiles.isPending ? (
        <ListSkeleton />
      ) : profiles.error ? (
        <EmptyState
          tone="error"
          title={t('common.errorTitle')}
          message={profiles.error.message}
          actionLabel={t('common.retry')}
          onAction={() => profiles.refetch()}
        />
      ) : (
        <View style={styles.list}>
          {(profiles.data ?? []).map((p) => (
            <ListRow
              key={p.id}
              title={p.full_name ?? p.username}
              subtitle={`@${p.username} · ${t(`profile.role.${p.role}`)} · ${p.email}`}
              icon={p.role === 'admin' ? 'shield-account' : 'account-hard-hat'}
              iconColor={p.is_active ? colors.primary : colors.textMuted}
              onPress={() => router.push({ pathname: '/user-form', params: { id: p.id } })}
              right={
                <View
                  style={[
                    styles.status,
                    { backgroundColor: p.is_active ? colors.status.online.bg : colors.status.offline.bg },
                  ]}
                >
                  <Text variant="label" color={p.is_active ? colors.status.online.fg : colors.status.offline.fg}>
                    {p.is_active ? 'Active' : 'Deactivated'}
                  </Text>
                </View>
              }
            />
          ))}
        </View>
      )}
    </Screen>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    list: {
      borderRadius: t.radius.lg,
      overflow: 'hidden',
      gap: StyleSheet.hairlineWidth,
      backgroundColor: t.colors.border,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: t.colors.border,
    },
    status: { paddingHorizontal: t.spacing.sm, paddingVertical: 2, borderRadius: t.radius.pill },
  }),
);

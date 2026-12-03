import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';

import { Banner, Button, SwitchRow, Text } from '@/components';
import { useT } from '@/i18n';

import type { RelayCommand } from './relay-protocol';
import { bleSession } from './session';
import { useBle } from './useBle';

/** Switches always show confirmed ESP32 GPIO output state, including automatic changes. */
export function BleRelayControls() {
  const t = useT();
  const ble = useBle();
  const cache = useQueryClient();
  const connected = ble.state === 'connected';
  const queryKey = ['ble-relays', ble.pairing?.peripheralId, ble.lastSampleAt === null] as const;
  const send = useMutation({
    mutationFn: async (command: RelayCommand) => {
      if (!connected || !bleSession.setRelay) throw new Error(t('bleControls.connectHint'));
      return bleSession.setRelay(command);
    },
    onMutate: () => cache.cancelQueries({ queryKey }),
    onSuccess: (state) => cache.setQueryData(queryKey, state),
    onSettled: () => {
      void cache.invalidateQueries({ queryKey });
    },
  });
  const status = useQuery({
    queryKey,
    queryFn: () => {
      if (!bleSession.readRelays) throw new Error(t('bleControls.firmwareHint'));
      return bleSession.readRelays();
    },
    enabled: connected && !send.isPending,
    refetchInterval: connected ? 1500 : false,
    retry: false,
    staleTime: 0,
  });
  const disabled = !connected || !status.data || !!status.error || send.isPending;
  return (
    <>
      <Text variant="caption" color="textMuted">
        {ble.lastSample?.serial ?? 'MANOKTEK_ESP32'} · {t(connected ? 'ble.connected' : 'ble.notConnected')}
      </Text>
      {(['fan', 'bulb'] as const).map((relay) => (
        <SwitchRow
          key={relay}
          large
          label={t(`bleControls.${relay}`)}
          value={status.data?.[relay] ?? false}
          hint={
            send.isPending
              ? t('bleControls.sending')
              : !connected
                ? t('bleControls.connectHint')
                : !status.data
                  ? t('bleControls.waiting')
                  : t(status.data[`${relay}_manual`] ? 'bleControls.manual' : 'bleControls.automatic')
          }
          disabled={disabled}
          onChange={(on) => send.mutate(relay === 'fan' ? { fan: on } : { bulb: on })}
        />
      ))}
      {status.error || send.error ? (
        <Banner
          tone="warning"
          icon="bluetooth-off"
          message={send.error?.message ?? `${t('bleControls.firmwareHint')} ${status.error?.message ?? ''}`}
        />
      ) : null}
      {connected ? (
        <>
          <Text variant="caption" color="textMuted">
            {t('bleControls.overrideHint')}
          </Text>
          <Button
            label={t('bleControls.auto')}
            variant="tonal"
            disabled={disabled || !(status.data?.fan_manual || status.data?.bulb_manual)}
            onPress={() => send.mutate({ auto: true })}
          />
        </>
      ) : (
        <Button label={t('ble.connect')} variant="tonal" onPress={() => router.push('/(operator)/bluetooth')} />
      )}
    </>
  );
}

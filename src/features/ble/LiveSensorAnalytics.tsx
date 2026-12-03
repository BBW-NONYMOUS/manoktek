import { useState } from 'react';

import { Card, ChoiceChips, Text, TrendChart } from '@/components';
import { useThresholds } from '@/features/dashboard/hooks';
import { useT } from '@/i18n';
import { DEFAULT_THRESHOLDS, PARAMETERS } from '@/shared/risk';

import type { LinkSnapshot } from './link';
import { recordValue } from './trends';

/** Same hardware data on Bluetooth and Analytics; raw samples remain distinct from validated records. */
export function LiveSensorAnalytics({
  recentSamples,
  localRecords,
}: Pick<LinkSnapshot, 'recentSamples' | 'localRecords'>) {
  const t = useT();
  const thresholds = useThresholds();
  const [source, setSource] = useState<'live' | 'saved'>('live');
  return (
    <>
      <Text variant="title">{t('ble.liveTrends')}</Text>
      <ChoiceChips
        label={t('ble.chartSource')}
        options={[
          { value: 'live', label: t('ble.liveSamples') },
          { value: 'saved', label: t('ble.savedHistory') },
        ]}
        value={source}
        onChange={setSource}
      />
      <Text color="textMuted">{t(source === 'live' ? 'ble.liveTrendsInfo' : 'ble.savedHistoryInfo')}</Text>
      {PARAMETERS.map((parameter) => {
        const points =
          source === 'live'
            ? recentSamples.map((sample) => {
                const value = Number.isFinite(sample[parameter]) ? sample[parameter] : null;
                return {
                  bucket_start: new Date(sample.at).toISOString(),
                  avg_value: value,
                  min_value: value,
                  max_value: value,
                  sample_count: value === null ? 0 : 1,
                };
              })
            : localRecords.slice(-288).map((record) => {
                const value = recordValue(record, parameter);
                return {
                  bucket_start: record.recorded_at,
                  avg_value: value,
                  min_value: value,
                  max_value: value,
                  sample_count: value !== null
                    ? parameter === 'ammonia'
                      ? record.ammonia_valid_samples
                      : record.dht_valid_samples
                    : 0,
                };
              });
        return (
          <Card key={parameter}>
            <Text variant="bodyStrong">
              {t(`param.${parameter}`)} · {t(`param.unit.${parameter}`)}
            </Text>
            <TrendChart
              points={points}
              parameter={parameter}
              bands={(thresholds.data ?? DEFAULT_THRESHOLDS).filter((b) => b.parameter === parameter)}
              period="day"
              accessibilityLabel={t('ble.liveTrendLabel', { parameter: t(`param.${parameter}`) })}
            />
          </Card>
        );
      })}
    </>
  );
}

import type { NodeStatus } from '@/data/types';
import { DEFAULT_THRESHOLDS } from '@/shared/risk';

import { deviceHealth, summarizeHouse, toNodeView, withLiveSample, worstPerParameter } from '../model';

const NOW = Date.parse('2026-10-07T07:00:00Z');
const recent = new Date(NOW - 2 * 60_000).toISOString();

function node(partial: Partial<NodeStatus>): NodeStatus {
  return {
    device_id: 'd',
    device_name: 'MT',
    house_id: 'h',
    house_name: 'House',
    node_location: 'center',
    status: 'online',
    last_seen: recent,
    assigned_user_id: null,
    temperature: 30,
    humidity: 60,
    dht_recorded_at: recent,
    ammonia_ppm: 10,
    ammonia_below_detection: false,
    ammonia_recorded_at: recent,
    dht_latest_status: 'valid',
    ammonia_latest_status: 'valid',
    last_event_type: null,
    last_event_at: null,
    ...partial,
  };
}

describe('deviceHealth', () => {
  it('reports offline first', () => {
    expect(deviceHealth(node({ status: 'offline', dht_latest_status: 'invalid' }), NOW)).toBe('offline');
  });
  it('reports a sensor fault when the newest record is not valid', () => {
    expect(deviceHealth(node({ ammonia_latest_status: 'incomplete' }), NOW)).toBe('fault');
  });
  it('reports syncing right after a reconnection', () => {
    expect(deviceHealth(node({ last_event_type: 'reconnected', last_event_at: recent }), NOW)).toBe('syncing');
    expect(
      deviceHealth(
        node({ last_event_type: 'reconnected', last_event_at: new Date(NOW - 3600_000).toISOString() }),
        NOW,
      ),
    ).toBe('online');
  });
});

describe('house summary', () => {
  const views = [
    toNodeView(node({ device_id: 'f', node_location: 'front' }), DEFAULT_THRESHOLDS, NOW),
    toNodeView(node({ device_id: 'm', node_location: 'middle', temperature: 33.5 }), DEFAULT_THRESHOLDS, NOW),
    toNodeView(node({ device_id: 'r', node_location: 'rear', ammonia_ppm: 27 }), DEFAULT_THRESHOLDS, NOW),
  ];

  it('uses the highest node risk and names the node and parameter', () => {
    const s = summarizeHouse(views);
    expect(s.level).toBe('high');
    expect(s.worst?.view.node.node_location).toBe('rear');
    expect(s.worst?.parameter).toBe('ammonia');
  });

  it('picks the worst node per parameter for the All sections view', () => {
    expect(worstPerParameter(views, 'temperature')?.view.node.node_location).toBe('middle');
    expect(worstPerParameter(views, 'ammonia')?.view.node.node_location).toBe('rear');
  });

  it('flags stale readings', () => {
    const old = new Date(NOW - 60 * 60_000).toISOString();
    expect(toNodeView(node({ dht_recorded_at: old, ammonia_recorded_at: old }), DEFAULT_THRESHOLDS, NOW).stale).toBe(
      true,
    );
    expect(views[0].stale).toBe(false);
  });
});

describe('withLiveSample', () => {
  const noRecord = node({
    temperature: null,
    humidity: null,
    dht_recorded_at: null,
    ammonia_ppm: null,
    ammonia_recorded_at: null,
    dht_latest_status: 'incomplete',
    ammonia_latest_status: 'incomplete',
  });
  const sample = { temperature: 29.7, humidity: 77.2, ammonia: 0 };

  it('shows the live sample while the node has no validated record', () => {
    const v = withLiveSample(toNodeView(noRecord, DEFAULT_THRESHOLDS, NOW), sample, NOW - 5_000, DEFAULT_THRESHOLDS, NOW);
    expect(v.classification.temperature.value).toBe(29.7);
    expect(v.classification.humidity.value).toBe(77.2);
    expect(v.classification.humidity.level).toBe('moderate');
    expect(v.node.ammonia_below_detection).toBe(true);
    expect(v.stale).toBe(false);
  });

  it('keeps a current validated record', () => {
    const view = toNodeView(node({}), DEFAULT_THRESHOLDS, NOW);
    expect(withLiveSample(view, sample, NOW - 5_000, DEFAULT_THRESHOLDS, NOW)).toBe(view);
  });

  it('replaces a record that has gone stale', () => {
    const old = new Date(NOW - 20 * 60_000).toISOString();
    const view = toNodeView(node({ dht_recorded_at: old, ammonia_recorded_at: old }), DEFAULT_THRESHOLDS, NOW);
    const v = withLiveSample(view, sample, NOW - 5_000, DEFAULT_THRESHOLDS, NOW);
    expect(v.classification.temperature.value).toBe(29.7);
  });

  it('ignores an old sample and failed sensor values', () => {
    const view = toNodeView(noRecord, DEFAULT_THRESHOLDS, NOW);
    expect(withLiveSample(view, sample, NOW - 5 * 60_000, DEFAULT_THRESHOLDS, NOW)).toBe(view);
    const v = withLiveSample(view, { temperature: NaN, humidity: NaN, ammonia: NaN }, NOW, DEFAULT_THRESHOLDS, NOW);
    expect(v).toBe(view);
  });
});

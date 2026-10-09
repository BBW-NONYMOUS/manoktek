import type { ActuatorCommand } from '@/data/types';

import { feedbackFor, hasPending } from '../model';

const NOW = Date.parse('2026-10-08T06:00:00Z');

const cmd = (over: Partial<ActuatorCommand>): ActuatorCommand => ({
  id: 1,
  device_id: 'd1',
  actuator_type: 'exhaust_fan',
  action: 'on',
  requested_by: 'u1',
  status: 'pending',
  override_until: null,
  error_message: null,
  created_at: '2026-10-08T05:59:00Z',
  expires_at: '2026-10-08T06:00:30Z',
  executed_at: null,
  updated_at: '2026-10-08T05:59:00Z',
  client_id: null,
  client_queued_at: null,
  ...over,
});

describe('command feedback', () => {
  it('a command queued on the phone (negative id) shows "waiting for internet" until its limit', () => {
    const queued = cmd({ id: -3, expires_at: '2026-10-08T06:09:00Z' });
    expect(feedbackFor([queued], 'exhaust_fan', NOW)).toEqual({ status: 'queued', until: '2026-10-08T06:09:00Z' });
    expect(hasPending([queued])).toBe(true);
  });

  it('a queued command past its limit shows as expired', () => {
    const queued = cmd({ id: -3, expires_at: '2026-10-08T05:59:30Z' });
    expect(feedbackFor([queued], 'exhaust_fan', NOW)).toEqual({ status: 'expired' });
  });

  it('a command on the server still waits for the sensor', () => {
    expect(feedbackFor([cmd({ id: 7 })], 'exhaust_fan', NOW)).toEqual({ status: 'pending' });
  });

  it('the newest command of that actuator wins', () => {
    const older = cmd({
      id: 7,
      status: 'executed',
      executed_at: '2026-10-08T05:59:30Z',
      created_at: '2026-10-08T05:58:00Z',
    });
    const newer = cmd({ id: -4, created_at: '2026-10-08T05:59:50Z', expires_at: '2026-10-08T06:09:50Z' });
    expect(feedbackFor([older, newer], 'exhaust_fan', NOW)).toMatchObject({ status: 'queued' });
    expect(feedbackFor([older, newer], 'heat_lamp', NOW)).toBeNull();
  });
});

import { wantsAlert } from '../model';

const prefs = (notify_moderate: boolean, notify_device: boolean) => ({ notify_moderate, notify_device });

describe('wantsAlert', () => {
  it('always shows High risk alerts', () => {
    expect(wantsAlert(prefs(false, false), { risk_level: 'high', alert_type: 'health' })).toBe(true);
    expect(wantsAlert(prefs(false, false), { risk_level: 'high', alert_type: 'device' })).toBe(true);
  });

  it('follows the Moderate warnings toggle for health alerts', () => {
    expect(wantsAlert(prefs(false, true), { risk_level: 'moderate', alert_type: 'health' })).toBe(false);
    expect(wantsAlert(prefs(true, false), { risk_level: 'moderate', alert_type: 'health' })).toBe(true);
  });

  it('follows the Sensor problems toggle for device alerts', () => {
    expect(wantsAlert(prefs(true, false), { risk_level: 'moderate', alert_type: 'device' })).toBe(false);
    expect(wantsAlert(prefs(false, true), { risk_level: 'moderate', alert_type: 'device' })).toBe(true);
  });

  it('shows everything before the profile has loaded', () => {
    expect(wantsAlert(null, { risk_level: 'moderate', alert_type: 'device' })).toBe(true);
  });
});

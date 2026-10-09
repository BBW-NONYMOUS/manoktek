import { DEFAULT_THRESHOLDS } from '@/shared/risk';

import { checkDraft, toDraft } from '../thresholds';

describe('threshold draft', () => {
  it('round-trips the defaults without issues', () => {
    for (const p of ['temperature', 'humidity', 'ammonia'] as const) {
      expect(checkDraft(p, toDraft(DEFAULT_THRESHOLDS, p)).issues).toEqual([]);
    }
  });

  it('flags non-numeric input on the right row', () => {
    const d = toDraft(DEFAULT_THRESHOLDS, 'ammonia');
    d[1] = { ...d[1], max: '2x' };
    expect(checkDraft('ammonia', d).issues).toEqual([{ index: 1, message: 'Enter numbers only' }]);
  });

  it('maps validation issues back to the draft row even when rows are out of order', () => {
    const d = toDraft(DEFAULT_THRESHOLDS, 'ammonia').reverse(); // High, Moderate, Low
    d[1] = { ...d[1], min: '16' }; // Moderate now starts at 16 → gap after Low (15)
    const { issues } = checkDraft('ammonia', d);
    expect(issues.some((i) => i.index === 1 && /Gap/.test(i.message))).toBe(true);
  });
});

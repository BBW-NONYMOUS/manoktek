import { DEFAULT_THRESHOLDS, validateBands, type ThresholdBand } from '..';

describe('validateBands', () => {
  it('accepts the defaults for every parameter', () => {
    expect(validateBands('temperature', DEFAULT_THRESHOLDS)).toEqual([]);
    expect(validateBands('humidity', DEFAULT_THRESHOLDS)).toEqual([]);
    expect(validateBands('ammonia', DEFAULT_THRESHOLDS)).toEqual([]);
  });

  const base: ThresholdBand[] = [
    { parameter: 'ammonia', risk_level: 'low', min_value: null, max_value: 15 },
    { parameter: 'ammonia', risk_level: 'moderate', min_value: 15, max_value: 25 },
    { parameter: 'ammonia', risk_level: 'high', min_value: 25, max_value: null },
  ];

  it('rejects gaps', () => {
    const bands = base.map((b, i) => (i === 1 ? { ...b, min_value: 16 } : b));
    expect(
      validateBands('ammonia', bands)
        .map((i) => i.message)
        .join(),
    ).toMatch(/Gap/);
  });

  it('rejects overlaps', () => {
    const bands = base.map((b, i) => (i === 2 ? { ...b, min_value: 20 } : b));
    expect(
      validateBands('ammonia', bands)
        .map((i) => i.message)
        .join(),
    ).toMatch(/Overlaps/);
  });

  it('rejects min >= max', () => {
    const bands = base.map((b, i) => (i === 1 ? { ...b, min_value: 15, max_value: 15 } : b));
    expect(validateBands('ammonia', bands).some((i) => /smaller/.test(i.message))).toBe(true);
  });

  it('requires exactly one safe range', () => {
    const bands = base.map((b) => ({ ...b, risk_level: 'moderate' as const }));
    expect(validateBands('ammonia', bands).some((i) => /exactly one Low/.test(i.message))).toBe(true);
  });

  it('rejects risk that decreases away from the safe range', () => {
    // safe → High → Moderate: risk drops as values get worse
    const bands: ThresholdBand[] = [
      base[0],
      { ...base[1], risk_level: 'high' },
      { ...base[2], risk_level: 'moderate' },
    ];
    expect(validateBands('ammonia', bands).some((i) => /must not decrease/.test(i.message))).toBe(true);
  });

  it('requires the highest range to be open-ended', () => {
    const bands = base.map((b, i) => (i === 2 ? { ...b, max_value: 100 } : b));
    expect(validateBands('ammonia', bands).some((i) => /no maximum/.test(i.message))).toBe(true);
  });
});

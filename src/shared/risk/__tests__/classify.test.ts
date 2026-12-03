import {
  DEFAULT_THRESHOLDS,
  adviceFor,
  aggregateHouseRisk,
  aggregateRisk,
  classifyReading,
  classifyValue,
  bandsFor,
  isConflict,
  type RiskLevel,
} from '..';

const T = DEFAULT_THRESHOLDS;

describe('classifyReading — paper Table 8 fixtures', () => {
  const fixtures: [number, number, number, RiskLevel][] = [
    [30.5, 65, 12, 'moderate'],
    [33.8, 74, 14, 'moderate'],
    [31.2, 68, 22, 'high'],
    [36.4, 83, 27, 'high'],
    [29.7, 60, 9, 'moderate'],
  ];

  it.each(fixtures)('T=%p H=%p NH3=%p → %p', (temperature, humidity, ammonia, expected) => {
    expect(classifyReading({ temperature, humidity, ammonia }, T).overall).toBe(expected);
  });
});

describe('continuous boundaries (no integer gaps)', () => {
  const temp = bandsFor('temperature', T);
  const hum = bandsFor('humidity', T);
  const nh3 = bandsFor('ammonia', T);

  it.each([
    [28.0, 'low'],
    [32.0, 'low'],
    [32.4, 'moderate'],
    [35.0, 'moderate'],
    [35.01, 'high'],
    [27.9, 'moderate'],
    [26.0, 'moderate'],
    [25.9, 'high'],
  ] as const)('temperature %p → %p', (v, level) => {
    expect(classifyValue(v, temp).level).toBe(level);
  });

  it.each([
    [50, 'low'],
    [70, 'low'],
    [70.5, 'moderate'],
    [80, 'moderate'],
    [80.1, 'high'],
    [49.5, 'moderate'],
    [39.9, 'high'],
  ] as const)('humidity %p → %p', (v, level) => {
    expect(classifyValue(v, hum).level).toBe(level);
  });

  it.each([
    [0, 'low'],
    [4.99, 'low'],
    [5, 'moderate'],
    [14.99, 'moderate'],
    [15, 'high'],
    [15.5, 'high'],
    [24, 'high'],
    [24.99, 'high'],
    [25, 'high'],
  ] as const)('ammonia %p → %p', (v, level) => {
    expect(classifyValue(v, nh3).level).toBe(level);
  });

  it('reports direction relative to the safe band', () => {
    expect(classifyValue(25, temp).direction).toBe('low');
    expect(classifyValue(36, temp).direction).toBe('high');
    expect(classifyValue(30, temp).direction).toBe('ok');
    expect(classifyValue(45, hum).direction).toBe('low');
  });

  it('fails safe (High) when a value is not covered by any band', () => {
    expect(classifyValue(100, [{ parameter: 'ammonia', risk_level: 'low', min_value: 0, max_value: 15 }]).level).toBe(
      'high',
    );
  });
});

describe('maximum aggregation', () => {
  it('never averages: one High makes the reading High', () => {
    expect(classifyReading({ temperature: 30, humidity: 60, ammonia: 30 }, T).overall).toBe('high');
    expect(aggregateRisk(['low', 'low', 'high'])).toBe('high');
  });

  it('ignores unknown parameters but still classifies the rest', () => {
    const c = classifyReading({ temperature: 33, humidity: null, ammonia: null }, T);
    expect(c.overall).toBe('moderate');
    expect(c.humidity.level).toBeNull();
    expect(aggregateRisk([null, undefined])).toBeNull();
  });

  it('lists the parameters that drive the overall risk', () => {
    expect(classifyReading({ temperature: 36, humidity: 60, ammonia: 26 }, T).drivers).toEqual([
      'temperature',
      'ammonia',
    ]);
  });

  it('treats ammonia below detection as Low and keeps the raw value for display', () => {
    const c = classifyReading({ temperature: 30, humidity: 60, ammonia: 3.2, ammoniaBelowDetection: true }, T);
    expect(c.ammonia.level).toBe('low');
    expect(c.ammonia.value).toBe(3.2);
  });
});

describe('aggregateHouseRisk', () => {
  it('takes the highest node and names it', () => {
    const nodes = [
      { node: 'Front', classification: classifyReading({ temperature: 30, humidity: 60, ammonia: 10 }, T) },
      { node: 'Middle', classification: classifyReading({ temperature: 33, humidity: 60, ammonia: 10 }, T) },
      { node: 'Rear', classification: classifyReading({ temperature: 30, humidity: 60, ammonia: 27 }, T) },
    ];
    const house = aggregateHouseRisk(nodes);
    expect(house.level).toBe('high');
    expect(house.affected).toEqual([{ node: 'Rear', parameters: ['ammonia'] }]);
  });
});

describe('advice', () => {
  it('detects the cold + stale-air conflict case', () => {
    const c = classifyReading({ temperature: 25, humidity: 60, ammonia: 28 }, T);
    expect(isConflict(c)).toBe(true);
    expect(adviceFor(c)[0].issue).toBe('issue.conflict');
  });

  it('orders advice most serious first', () => {
    const c = classifyReading({ temperature: 33, humidity: 85, ammonia: 3 }, T);
    expect(adviceFor(c).map((a) => a.parameter)).toEqual(['humidity', 'temperature']);
  });

  it('returns a single all-good entry for Low conditions', () => {
    const c = classifyReading({ temperature: 30, humidity: 60, ammonia: 3 }, T);
    expect(adviceFor(c)).toEqual([{ parameter: null, level: 'low', issue: 'issue.allGood', action: 'action.allGood' }]);
  });
});

describe('stale below-detection flags', () => {
  it.each([15, 28])('keeps %p ppm High despite a stale flag', (ammonia) => {
    expect(
      classifyReading({ temperature: 30, humidity: 60, ammonia, ammoniaBelowDetection: true }, T).ammonia.level,
    ).toBe('high');
  });
  it('keeps a missing ammonia reading unknown', () => {
    expect(
      classifyReading({ temperature: 30, humidity: 60, ammonia: null, ammoniaBelowDetection: true }, T).ammonia.level,
    ).toBeNull();
  });
});

it('upgrades previous ammonia defaults from an offline cache', () => {
  const legacy = [
    { parameter: 'ammonia', risk_level: 'low', min_value: null, max_value: 15 },
    { parameter: 'ammonia', risk_level: 'moderate', min_value: 15, max_value: 24.99 },
    { parameter: 'ammonia', risk_level: 'high', min_value: 24.99, max_value: null },
  ] as const;
  expect(classifyReading({ temperature: null, humidity: null, ammonia: 5 }, legacy).ammonia.level).toBe('moderate');
  expect(classifyReading({ temperature: null, humidity: null, ammonia: 15 }, legacy).ammonia.level).toBe('high');
});

import { render, screen } from '@testing-library/react-native';

import { classifyReading, DEFAULT_THRESHOLDS } from '@/shared/risk';
import { formatValue } from '@/lib/format';
import { AmmoniaRiskCard } from '../AmmoniaRiskCard';

jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));

it.each([
  [0, 'LOW RISK', 'Below 5 ppm'],
  [4.99, 'LOW RISK', 'Below 5 ppm'],
  [5, 'MODERATE RISK', '5 ppm'],
  [14.9, 'MODERATE RISK', '14.9 ppm'],
  [14.99, 'MODERATE RISK', '14.99 ppm'],
  [15, 'HIGH RISK', '15 ppm'],
  [28, 'HIGH RISK', '28 ppm'],
  [null, 'NO DATA', '—'],
])('keeps ammonia %p consistent even when temperature is High', (ammonia, title, value) => {
  const reading = classifyReading(
    { temperature: 38, humidity: 60, ammonia: ammonia as number | null },
    DEFAULT_THRESHOLDS,
  );
  render(
    <AmmoniaRiskCard
      ammonia={formatValue('ammonia', reading.ammonia.value)}
      ammoniaLevel={reading.ammonia.level}
      ammoniaStatus="Ammonia status"
      safeRange="< 5 ppm"
      updatedText="Updated just now"
    />,
  );
  expect(screen.getByText(title as string)).toBeTruthy();
  expect(screen.getByText(`Ammonia Level: ${value}`)).toBeTruthy();
});

import { fireEvent, render, screen } from '@testing-library/react-native';

import { ActuatorToggle } from '../ActuatorToggle';
import { ParameterCard } from '../ParameterCard';
import { RiskBadge } from '../RiskBadge';

jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));

describe('RiskBadge', () => {
  it('always shows a text label (never color alone)', () => {
    render(<RiskBadge level="high" />);
    expect(screen.getByText('High risk')).toBeTruthy();
    expect(screen.getByLabelText('Risk level High risk')).toBeTruthy();
  });

  it('shows "No data" when the level is unknown', () => {
    render(<RiskBadge level={null} short />);
    expect(screen.getByText('No data')).toBeTruthy();
  });
});

describe('ParameterCard', () => {
  it('does not present missing ammonia as low or below detection from stale flags', () => {
    render(
      <ParameterCard
        parameter="ammonia"
        value={null}
        belowDetection
        level="low"
        direction="ok"
        safeRange="≤ 15 ppm"
        updatedText="Updated just now"
      />,
    );
    expect(screen.queryByText('Below 5 ppm')).toBeNull();
    expect(screen.queryByText('ppm')).toBeNull();
    expect(screen.getByLabelText(/No reading.*No data/)).toBeTruthy();
  });

  it('shows ammonia under the detection limit as "Below 5 ppm", never 0', () => {
    render(
      <ParameterCard
        parameter="ammonia"
        value={3.1}
        belowDetection
        level="low"
        direction="ok"
        safeRange="≤ 15 ppm"
        updatedText="Updated just now"
      />,
    );
    expect(screen.getByText('Below 5 ppm')).toBeTruthy();
    expect(screen.queryByText('0')).toBeNull();
    expect(screen.queryByText('ppm')).toBeNull();
  });

  it('uses plain language for the condition (read out; the Figma card shows only value and target)', () => {
    render(
      <ParameterCard
        parameter="temperature"
        value={36.2}
        level="high"
        direction="high"
        safeRange="28–32 °C"
        updatedText="Updated 1 min ago"
      />,
    );
    expect(screen.getByText('36.2')).toBeTruthy();
    expect(screen.getByLabelText(/Too hot/)).toBeTruthy();
    expect(screen.queryByText('Too hot')).toBeNull();
  });
});

describe('ActuatorToggle', () => {
  it('requests the opposite state when pressed', () => {
    const onRequestChange = jest.fn();
    render(
      <ActuatorToggle
        type="exhaust_fan"
        state="off"
        sourceText="Automatic · 2:30 PM"
        onRequestChange={onRequestChange}
      />,
    );
    fireEvent.press(screen.getByRole('switch'));
    expect(onRequestChange).toHaveBeenCalledWith('on');
  });

  it('is disabled with an explanation while the node is offline', () => {
    const onRequestChange = jest.fn();
    render(
      <ActuatorToggle
        type="heat_lamp"
        state="on"
        sourceText="Manual · 2:30 PM"
        disabledReason="Remote control is off because this sensor is offline."
        onRequestChange={onRequestChange}
      />,
    );
    fireEvent.press(screen.getByRole('switch'));
    expect(onRequestChange).not.toHaveBeenCalled();
    expect(screen.getByText('Remote control is off because this sensor is offline.')).toBeTruthy();
  });

  it('shows pending feedback while the device has not confirmed', () => {
    render(
      <ActuatorToggle
        type="led_light"
        state="off"
        sourceText="—"
        feedback={{ status: 'pending' }}
        onRequestChange={jest.fn()}
      />,
    );
    expect(screen.getByText('Sending to the sensor…')).toBeTruthy();
  });
});

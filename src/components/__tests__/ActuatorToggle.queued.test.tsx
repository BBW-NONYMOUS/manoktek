import { render, screen } from '@testing-library/react-native';

import { ActuatorToggle } from '../ActuatorToggle';

jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));

describe('ActuatorToggle while a command waits for internet', () => {
  it('says when it will be cancelled and blocks a second tap', () => {
    const onRequestChange = jest.fn();
    render(
      <ActuatorToggle
        type="exhaust_fan"
        state="off"
        sourceText="Automatic · 2:30 PM"
        feedback={{ status: 'queued', until: '2026-10-08T06:42:00Z' }}
        onRequestChange={onRequestChange}
      />,
    );
    expect(screen.getByText('Waiting for internet — sends automatically, or is cancelled at 2:42 PM')).toBeTruthy();
    expect(screen.getByRole('switch').props.accessibilityState).toMatchObject({ disabled: true });
  });
});

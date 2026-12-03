export interface RelayState {
  fan: boolean;
  bulb: boolean;
  fan_manual: boolean;
  bulb_manual: boolean;
  ack: number;
}
export type RelayCommand = { fan: boolean } | { bulb: boolean } | { auto: true };

export function parseRelayState(value: string): RelayState {
  const state = JSON.parse(atob(value));
  if (
    !state ||
    ['fan', 'bulb', 'fan_manual', 'bulb_manual'].some((key) => typeof state[key] !== 'boolean') ||
    !Number.isSafeInteger(state.ack) || state.ack < 0 || state.ack > 0xffffffff
  ) {
    throw new Error('ESP32 returned an invalid relay status.');
  }
  return state as RelayState;
}

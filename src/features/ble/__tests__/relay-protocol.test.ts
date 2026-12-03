import { parseRelayState } from '../relay-protocol';
it('reads both actual outputs and manual modes', () => {
  const state = { ack: 42, fan: false, bulb: true, fan_manual: true, bulb_manual: false };
  expect(parseRelayState(btoa(JSON.stringify(state)))).toEqual(state);
});
it('refuses partial or non-boolean status rather than treating unknown as off', () => {
  expect(() => parseRelayState(btoa('{"fan":0}'))).toThrow();
  expect(() => parseRelayState(btoa('{}'))).toThrow();
});
it.each([-1, 0x100000000, 1.5])('refuses invalid firmware command acknowledgements: %s', (ack) => {
  expect(() => parseRelayState(btoa(JSON.stringify({
    ack, fan: false, bulb: false, fan_manual: false, bulb_manual: false,
  })))).toThrow();
});

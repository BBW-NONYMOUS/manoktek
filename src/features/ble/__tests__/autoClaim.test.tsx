import { render, waitFor } from '@testing-library/react-native';

import { usePairings } from '../pairings';
import { BleAutoClaim, resetBle } from '../useBle';

const mockClaim = jest.fn();
jest.mock('@/data', () => ({
  api: {
    claimBleNode: (serial: string) => mockClaim(serial),
    getSession: async () => ({ userId: 'u1' }),
  },
}));
jest.mock('../local-records', () => ({
  loadLocalRecords: jest.fn(),
  saveLocalRecords: jest.fn(),
  transferLocalRecords: jest.fn(),
}));
jest.mock('../local-samples', () => ({ saveLocalSample: jest.fn(), transferLocalSamples: jest.fn() }));

const mockLink = {
  snap: { state: 'connected', lastSample: { serial: 'MANOKTEK-ESP32-001' }, lastSampleAt: 1 } as Record<string, unknown>,
  connect: jest.fn(async (_p: unknown) => undefined),
  disconnect: jest.fn(async () => undefined),
  reset: jest.fn(async () => undefined),
};
jest.mock('../link', () => ({
  createBleLink: () => ({
    subscribe: () => () => undefined,
    getSnapshot: () => mockLink.snap,
    connect: (p: unknown) => mockLink.connect(p),
    disconnect: () => mockLink.disconnect(),
    reset: () => mockLink.reset(),
  }),
}));

beforeEach(async () => {
  await resetBle();
  jest.clearAllMocks();
  mockLink.snap = { state: 'connected', lastSample: { serial: 'MANOKTEK-ESP32-001' }, lastSampleAt: 1 };
});

it('a direct connection is registered to the node with the serial the ESP32 sends', async () => {
  mockClaim.mockResolvedValue('d1');
  usePairings.getState().pair({ deviceId: null, peripheralId: 'AA', serial: null });
  render(<BleAutoClaim />);
  const paired = { deviceId: 'd1', peripheralId: 'AA', serial: 'MANOKTEK-ESP32-001', ownerId: 'u1' };
  await waitFor(() => expect(mockLink.connect).toHaveBeenCalledWith(paired));
  expect(mockClaim).toHaveBeenCalledWith('MANOKTEK-ESP32-001');
  expect(usePairings.getState().pairing).toEqual(paired);
});

it('a refused registration keeps the direct connection', async () => {
  mockClaim.mockRejectedValue(new Error('No sensor node is registered with this serial key id'));
  usePairings.getState().pair({ deviceId: null, peripheralId: 'AA', serial: null });
  render(<BleAutoClaim />);
  await waitFor(() => expect(mockClaim).toHaveBeenCalled());
  expect(mockLink.connect).not.toHaveBeenCalled();
  expect(usePairings.getState().pairing?.deviceId).toBeNull();
});

it('does nothing for a node that is already registered or before a sample arrives', async () => {
  usePairings.getState().pair({ deviceId: 'd1', peripheralId: 'AA', serial: 'MANOKTEK-ESP32-001' });
  const view = render(<BleAutoClaim />);
  view.unmount();
  mockLink.snap = { state: 'connected', lastSample: null, lastSampleAt: null };
  usePairings.getState().pair({ deviceId: null, peripheralId: 'AA', serial: null });
  render(<BleAutoClaim />);
  await Promise.resolve();
  expect(mockClaim).not.toHaveBeenCalled();
});

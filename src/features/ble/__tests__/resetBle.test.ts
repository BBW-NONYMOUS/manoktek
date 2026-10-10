import { usePairings } from '../pairings';
import { resetBle } from '../useBle';

jest.mock('@/data', () => ({ api: { ingestBleReadings: jest.fn(), bleHeartbeat: jest.fn() } }));

it('sign-out forgets the paired sensor so the next user does not inherit it', async () => {
  usePairings.getState().pair({ deviceId: 'd1', peripheralId: 'AA', serial: null });
  await resetBle();
  expect(usePairings.getState().pairing).toBeNull();
});

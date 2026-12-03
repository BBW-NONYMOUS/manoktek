import type { Device, House } from '@/data';

import { registerBleNode } from '../register';

const mockApi = {
  listDevices: jest.fn(),
  getHouses: jest.fn(),
  saveHouse: jest.fn(),
  saveDevice: jest.fn(),
};
jest.mock('@/data', () => {
  const actual = jest.requireActual('@/data/api');
  return {
    get api() {
      return mockApi;
    },
    ApiError: actual.ApiError,
  };
});

const house = (id: string, name = 'House'): House => ({ id, name }) as House;
const device = (over: Partial<Device>): Device =>
  ({ id: 'd1', device_name: 'Node', house_id: 'h1', node_location: 'center', serial_id: null, ...over }) as Device;

describe('registerBleNode', () => {
  beforeEach(() => {
    Object.values(mockApi).forEach((f) => f.mockReset());
    mockApi.saveDevice.mockImplementation(async (input) => device({ id: 'new', ...input }));
    mockApi.saveHouse.mockImplementation(async (input) => house('h-new', input.name));
  });

  it('reuses the node that already has this serial key id', async () => {
    const existing = device({ id: 'd7', serial_id: 'MANOKTEK-ESP32-001' });
    mockApi.listDevices.mockResolvedValue([existing]);
    await expect(registerBleNode('MANOKTEK-ESP32-001', 'u1')).resolves.toBe(existing);
    expect(mockApi.saveDevice).not.toHaveBeenCalled();
  });

  it('creates a house and a node assigned to the user when nothing is registered', async () => {
    mockApi.listDevices.mockResolvedValue([]);
    mockApi.getHouses.mockResolvedValue([]);
    await registerBleNode('MANOKTEK-ESP32-001', 'u1');
    expect(mockApi.saveHouse).toHaveBeenCalledWith(expect.objectContaining({ classification: 'backyard' }));
    expect(mockApi.saveDevice).toHaveBeenCalledWith({
      device_name: 'MANOKTEK-ESP32-001',
      house_id: 'h-new',
      node_location: 'center',
      assigned_user_id: 'u1',
      serial_id: 'MANOKTEK-ESP32-001',
    });
  });

  it('uses a free position and a unique name in the existing house', async () => {
    mockApi.listDevices.mockResolvedValue([device({ device_name: 'MANOKTEK-ESP32-001', node_location: 'center' })]);
    mockApi.getHouses.mockResolvedValue([house('h1')]);
    await registerBleNode('MANOKTEK-ESP32-001', 'u1');
    expect(mockApi.saveHouse).not.toHaveBeenCalled();
    expect(mockApi.saveDevice).toHaveBeenCalledWith(
      expect.objectContaining({ house_id: 'h1', node_location: 'front', device_name: 'MANOKTEK-ESP32-001 (2)' }),
    );
  });

  it('explains a full house', async () => {
    mockApi.listDevices.mockResolvedValue(
      (['center', 'front', 'middle', 'rear'] as const).map((l, i) => device({ id: `d${i}`, node_location: l })),
    );
    mockApi.getHouses.mockResolvedValue([house('h1', 'Barn A')]);
    await expect(registerBleNode('MANOKTEK-ESP32-001', 'u1')).rejects.toMatchObject({ code: 'house_full' });
  });
});

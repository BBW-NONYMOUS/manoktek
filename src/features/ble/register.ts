import { api, ApiError, type Device, type NodeLocation } from '@/data';
import { t } from '@/i18n';

const LOCATIONS: NodeLocation[] = ['center', 'front', 'middle', 'rear'];

/**
 * Admin shortcut: register the ESP32 heard over Bluetooth as a sensor node, so
 * its 5-minute records upload to the database (Dashboard, Analytics, alerts).
 * Reuses the node that already has this serial key id; otherwise adds one to
 * the first house, creating a house first when there is none. Works offline
 * (queued like the Admin forms).
 */
export async function registerBleNode(serial: string, userId: string): Promise<Device> {
  const devices = await api.listDevices();
  const existing = devices.find((d) => d.serial_id === serial);
  if (existing) return existing;

  const houses = await api.getHouses();
  const house =
    houses[0] ??
    (await api.saveHouse({
      name: t('ble.defaultHouseName'),
      classification: 'backyard',
      length_m: 10,
      width_m: 10,
      chick_count: 0,
      location: null,
    }));

  const used = new Set(devices.filter((d) => d.house_id === house.id).map((d) => d.node_location));
  const location = LOCATIONS.find((l) => !used.has(l));
  if (!location) throw new ApiError(t('ble.houseFull', { house: house.name }), 'house_full');

  const names = new Set(devices.map((d) => d.device_name));
  let name = serial;
  for (let n = 2; names.has(name); n++) name = `${serial} (${n})`;

  return api.saveDevice({
    device_name: name,
    house_id: house.id,
    node_location: location,
    assigned_user_id: userId,
    serial_id: serial,
  });
}

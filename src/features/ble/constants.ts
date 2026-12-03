/** What the ESP32 node advertises over Bluetooth Low Energy (firmware contract). */
export const BLE_DEVICE_NAME = 'MANOKTEK_ESP32';
/** Serial key id the firmware sends as `id` (SERIAL_KEY_ID), used until a message names another. */
export const BLE_DEFAULT_SERIAL = 'MANOKTEK-ESP32-001';
export const BLE_SERVICE_UUID = '7a6d1001-6b2f-4c8e-9d31-8f2a6b1c0001';
/** Notify/read characteristic: one JSON sample per notification. */
export const BLE_READING_CHAR_UUID = '7a6d1002-6b2f-4c8e-9d31-8f2a6b1c0001';
export const BLE_CONTROL_CHAR_UUID = '7a6d1003-6b2f-4c8e-9d31-8f2a6b1c0001';

export const SCAN_TIMEOUT_MS = 15_000;

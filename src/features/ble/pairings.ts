import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { secureStorage } from '@/lib/storage';

/** The ESP32 this phone is paired with, and which sensor node it is. */
export interface Pairing {
  /** null connects directly before a cloud node has been registered. */
  deviceId: string | null;
  peripheralId: string;
  ownerId?: string;
  /** Expected serial key id in each message (devices.serial_id), if known */
  serial: string | null;
}

interface PairingState {
  pairing: Pairing | null;
  pair: (p: Pairing) => void;
  forget: () => void;
}

/** Remembered on this phone so the app reconnects by itself. */
export const usePairings = create<PairingState>()(
  persist(
    (set) => ({
      pairing: null,
      pair: (pairing) => set({ pairing }),
      forget: () => set({ pairing: null }),
    }),
    {
      name: 'manoktek.ble-pairing',
      version: 1,
      storage: createJSONStorage(() => secureStorage),
      partialize: ({ pairing }) => ({ pairing }),
    },
  ),
);

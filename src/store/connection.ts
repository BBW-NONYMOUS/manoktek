import { create } from 'zustand';

interface ConnectionState {
  /** Phone has internet */
  online: boolean;
  /** Realtime channel is subscribed */
  realtime: boolean;
  setOnline: (online: boolean) => void;
  setRealtime: (realtime: boolean) => void;
}

/** Connectivity flags shown as banners ("No internet — showing data from 14:32"). */
export const useConnection = create<ConnectionState>((set) => ({
  online: true,
  realtime: true,
  setOnline: (online) => set({ online }),
  setRealtime: (realtime) => set({ realtime }),
}));

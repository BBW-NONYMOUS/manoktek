import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { secureStorage } from '@/lib/storage';

/** `'all'` = the whole house (multi-node houses aggregate across nodes). */
export type NodeSelection = string | 'all';

interface SelectionState {
  houseId: string | null;
  nodeId: NodeSelection;
  selectHouse: (houseId: string) => void;
  selectNode: (nodeId: NodeSelection) => void;
  reset: () => void;
}

/** Which poultry house / sensor node the operator is looking at. */
export const useSelection = create<SelectionState>()(
  persist(
    (set) => ({
      houseId: null,
      nodeId: 'all',
      selectHouse: (houseId) => set({ houseId, nodeId: 'all' }),
      selectNode: (nodeId) => set({ nodeId }),
      reset: () => set({ houseId: null, nodeId: 'all' }),
    }),
    {
      name: 'manoktek.selection',
      storage: createJSONStorage(() => secureStorage),
      partialize: ({ houseId, nodeId }) => ({ houseId, nodeId }),
    },
  ),
);

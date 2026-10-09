import { useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { secureStorage } from '@/lib/storage';

export type ThemePreference = 'system' | 'light' | 'dark';
export type Language = 'en' | 'fil' | 'ceb';

/** The last account that signed in on this phone ("Welcome back, Jayson"). */
export interface RememberedAccount {
  email: string;
  name: string;
}

interface PreferencesState {
  theme: ThemePreference;
  language: Language;
  /** Onboarding (Info 1–3 + Get Started) has been seen on this phone */
  onboarded: boolean;
  lastAccount: RememberedAccount | null;
  /** Vibrate for alerts that arrive while the app is open */
  vibrate: boolean;
  /** Silence the alert sound on this phone (High alerts still show) */
  muteAlarm: boolean;
  setTheme: (theme: ThemePreference) => void;
  setLanguage: (language: Language) => void;
  setOnboarded: (onboarded: boolean) => void;
  setLastAccount: (account: RememberedAccount | null) => void;
  setVibrate: (vibrate: boolean) => void;
  setMuteAlarm: (muteAlarm: boolean) => void;
}

/** UI preferences that belong to this phone (persisted locally). */
export const usePreferences = create<PreferencesState>()(
  persist(
    (set) => ({
      theme: 'system',
      language: 'en',
      onboarded: false,
      lastAccount: null,
      vibrate: true,
      muteAlarm: false,
      setTheme: (theme) => set({ theme }),
      setLanguage: (language) => set({ language }),
      setOnboarded: (onboarded) => set({ onboarded }),
      setLastAccount: (lastAccount) => set({ lastAccount }),
      setVibrate: (vibrate) => set({ vibrate }),
      setMuteAlarm: (muteAlarm) => set({ muteAlarm }),
    }),
    {
      name: 'manoktek.preferences',
      version: 1,
      migrate: (persisted) => {
        const prefs = persisted as Partial<PreferencesState>;
        const email = prefs.lastAccount?.email;
        if (email === 'admin@manoktek.local' || email === 'operator@manoktek.local') {
          return { ...prefs, lastAccount: null };
        }
        return prefs;
      },
      storage: createJSONStorage(() => secureStorage),
      partialize: ({ theme, language, onboarded, lastAccount, vibrate, muteAlarm }) => ({
        theme,
        language,
        onboarded,
        lastAccount,
        vibrate,
        muteAlarm,
      }),
    },
  ),
);

/** True once persisted preferences have been read from storage. */
function subscribeToHydration(onChange: () => void) {
  const offStart = usePreferences.persist.onHydrate(onChange);
  const offFinish = usePreferences.persist.onFinishHydration(onChange);
  return () => {
    offStart();
    offFinish();
  };
}

export function usePreferencesHydrated(): boolean {
  return useSyncExternalStore(subscribeToHydration, usePreferences.persist.hasHydrated, () => false);
}

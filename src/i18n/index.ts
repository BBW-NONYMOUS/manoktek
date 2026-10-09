import { I18n, type TranslateOptions } from 'i18n-js';
import { useCallback } from 'react';

import { usePreferences, type Language } from '@/store/preferences';

import ceb from './locales/ceb';
import en from './locales/en';
import fil from './locales/fil';

export const i18n = new I18n({ en, fil, ceb });
i18n.defaultLocale = 'en';
i18n.enableFallback = true;
i18n.missingBehavior = 'guess';

/** English ships complete; Filipino and Cebuano are scaffolds that fall back to English. */
export const LANGUAGES: Language[] = ['en', 'fil', 'ceb'];

i18n.locale = usePreferences.getState().language;
usePreferences.subscribe((s) => {
  i18n.locale = s.language;
});

/** Translate outside React (e.g. notification channel names). */
export function t(key: string, options?: TranslateOptions): string {
  return i18n.t(key, options);
}

/** Translate inside React; re-renders when the language changes. */
export function useT() {
  const language = usePreferences((s) => s.language);
  return useCallback(
    (key: string, options?: TranslateOptions) => i18n.t(key, { locale: language, ...options }),
    [language],
  );
}

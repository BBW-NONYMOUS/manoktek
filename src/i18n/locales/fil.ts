import type { Translations } from './en';

/**
 * Filipino — scaffold. Only a few strings are drafted; everything else falls
 * back to English. Have a native speaker review before enabling at launch.
 */
const fil: Translations = {
  tabs: { home: 'Home', controls: 'Kontrol', history: 'Kasaysayan', alerts: 'Babala', more: 'Iba pa' },
  risk: {
    level: { low: 'Mababa', moderate: 'Katamtaman', high: 'Mataas', unknown: 'Walang datos' },
  },
  issue: {
    temperature: { high: 'Masyadong mainit', low: 'Masyadong malamig' },
    allGood: 'Maayos ang inyong manukan',
  },
  dashboard: { question: 'Maayos ba ang aking manukan?', whatToDo: 'Ano ang gagawin' },
};

export default fil;

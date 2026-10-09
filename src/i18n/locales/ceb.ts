import type { Translations } from './en';

/**
 * Bisaya / Cebuano — scaffold. Only a few strings are drafted; everything else
 * falls back to English. Have a native speaker review before enabling at launch.
 */
const ceb: Translations = {
  tabs: { home: 'Home', controls: 'Kontrol', history: 'Kasaysayan', alerts: 'Pahibalo', more: 'Uban pa' },
  risk: {
    level: { low: 'Ubos', moderate: 'Tunga-tunga', high: 'Taas', unknown: 'Walay datos' },
  },
  issue: {
    temperature: { high: 'Init kaayo', low: 'Bugnaw kaayo' },
    allGood: 'Maayo ang imong manukan',
  },
  dashboard: { question: 'Maayo ba ang akong manukan?', whatToDo: 'Unsay buhaton' },
};

export default ceb;

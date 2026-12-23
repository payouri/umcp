import type { Texts } from './i18n/fr/index.ts';
import type { Language } from './i18n/language.ts';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** « il y a 3 min » in the language of `t`, from a date and the current time. A date in the future reads as now. */
export function ago(t: Texts, iso: string, now: number): string {
  const elapsed = Math.max(0, now - Date.parse(iso));
  if (elapsed < 5 * SECOND) return t.states.justNow;
  if (elapsed < MINUTE) {
    return t.states.secondsAgo(Math.floor(elapsed / SECOND));
  }
  if (elapsed < HOUR) return t.states.minutesAgo(Math.floor(elapsed / MINUTE));
  if (elapsed < DAY) return t.states.hoursAgo(Math.floor(elapsed / HOUR));
  return t.states.daysAgo(Math.floor(elapsed / DAY));
}

/** How long a call has run: « 850 ms », « 12 s », « 3 min 05 s ». */
export function duration(ms: number): string {
  if (ms < SECOND) return `${ms} ms`;
  if (ms < MINUTE) return `${Math.floor(ms / SECOND)} s`;
  const seconds = Math.floor((ms % MINUTE) / SECOND);
  return `${Math.floor(ms / MINUTE)} min ${String(seconds).padStart(2, '0')} s`;
}

const dateIn = (locale: string) =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });

const DATES: Record<Language, Intl.DateTimeFormat> = {
  fr: dateIn('fr-FR'),
  en: dateIn('en-US'),
};

export function formatDate(iso: string, language: Language): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : DATES[language].format(date);
}

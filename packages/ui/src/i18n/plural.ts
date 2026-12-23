import type { Language } from './language.ts';

/** One whole sentence per case. */
export interface PluralForms {
  /** For the sentences in « aucun » and "no": no plural rule tells zero apart. */
  zero?: string;
  one: string;
  other: string;
}

const RULES: Record<Language, Intl.PluralRules> = {
  fr: new Intl.PluralRules('fr'),
  en: new Intl.PluralRules('en'),
};

export function plural(
  language: Language,
  count: number,
  { zero, one, other }: PluralForms,
): string {
  if (count === 0 && zero !== undefined) return zero;
  return RULES[language].select(count) === 'one' ? one : other;
}

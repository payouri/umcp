const KEY = 'umcp.language';

export const LANGUAGES = ['fr', 'en'] as const;
export type Language = (typeof LANGUAGES)[number];

/** Each language written in itself, so it is the same in every catalogue. */
export const LANGUAGE_NAMES: Record<Language, string> = {
  fr: 'Français',
  en: 'English',
};

export const toLanguage = (value: unknown): Language | undefined =>
  LANGUAGES.find((language) => language === value);

/** The first of the browser's languages the UI knows, `fr-CA` counting as French. */
export function preferredLanguage(tags: readonly string[]): Language {
  for (const tag of tags) {
    const language = toLanguage(tag.split('-')[0]?.toLowerCase());
    if (language !== undefined) return language;
  }
  return 'en';
}

function savedLanguage(): Language | undefined {
  try {
    return toLanguage(localStorage.getItem(KEY));
  } catch {
    return undefined;
  }
}

/** The operator's choice for this browser, or else what the browser asks for. */
export function initialLanguage(): Language {
  return savedLanguage() ?? preferredLanguage(navigator.languages);
}

export function saveLanguage(language: Language): void {
  try {
    localStorage.setItem(KEY, language);
  } catch {
    // Kept in memory by the caller until the page is reloaded.
  }
}

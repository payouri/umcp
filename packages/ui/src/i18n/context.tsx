import {
  createContext,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import { en } from './en/index.ts';
import { fr, type Texts } from './fr/index.ts';
import { initialLanguage, type Language, saveLanguage } from './language.ts';

const TEXTS: Record<Language, Texts> = { fr, en };

interface LanguageChoice {
  language: Language;
  choose: (language: Language) => void;
}

// French without a provider, for a component rendered on its own.
const LanguageContext = createContext<LanguageChoice>({
  language: 'fr',
  choose: () => {},
});

/** The language of the whole app, which the page's `lang` follows. */
export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState(initialLanguage);
  useLayoutEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  const choice = useMemo(
    () => ({
      language,
      choose: (next: Language) => {
        saveLanguage(next);
        setLanguage(next);
      },
    }),
    [language],
  );
  return <LanguageContext value={choice}>{children}</LanguageContext>;
}

export const useLanguage = () => useContext(LanguageContext);

/** The catalogue of the current language. A pure function takes it as an argument. */
export const useTexts = (): Texts => TEXTS[useLanguage().language];

import { Fragment } from 'react';
import { Button } from './components/ui/button.tsx';
import { useLanguage, useTexts } from './i18n/context.tsx';
import { LANGUAGE_NAMES, LANGUAGES } from './i18n/language.ts';

/** « Français · English »: the choice of who is not signed in yet. */
export function LanguageSwitch() {
  const { language, choose } = useLanguage();
  const t = useTexts();
  return (
    <fieldset className="flex items-center justify-center gap-1 text-(color:--muted-foreground)">
      <legend className="sr-only">{t.common.language}</legend>
      {LANGUAGES.map((option, index) => (
        <Fragment key={option}>
          {index > 0 && <span aria-hidden>·</span>}
          <Button
            variant="ghost"
            size="sm"
            lang={option}
            aria-pressed={option === language}
            className="underline-offset-4 aria-pressed:text-(color:--foreground) aria-pressed:underline"
            onClick={() => choose(option)}
          >
            {LANGUAGE_NAMES[option]}
          </Button>
        </Fragment>
      ))}
    </fieldset>
  );
}

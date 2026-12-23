import { Label } from './components/ui/label.tsx';
import { Select, SelectItem } from './components/ui/select.tsx';
import { useLanguage, useTexts } from './i18n/context.tsx';
import { LANGUAGE_NAMES, LANGUAGES, toLanguage } from './i18n/language.ts';

/** What is kept in this browser and not in the Config: it applies as it is chosen. */
export function BrowserSettings() {
  const { language, choose } = useLanguage();
  const t = useTexts();
  return (
    <section
      aria-labelledby="browser-settings-title"
      className="flex flex-col gap-4 rounded-(--radius-card) border bg-(color:--card) p-4"
    >
      <h2 id="browser-settings-title" className="font-medium">
        {t.settings.thisBrowser}
      </h2>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="language">{t.common.language}</Label>
        <Select
          id="language"
          value={language}
          onValueChange={(value) => {
            const chosen = toLanguage(value);
            if (chosen !== undefined) choose(chosen);
          }}
        >
          {LANGUAGES.map((option) => (
            <SelectItem key={option} value={option}>
              <span lang={option}>{LANGUAGE_NAMES[option]}</span>
            </SelectItem>
          ))}
        </Select>
      </div>
    </section>
  );
}

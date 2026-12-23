import { INSTRUCTIONS_LIMIT } from '@umcp/contracts';
import { useId } from 'react';
import { Button } from './components/ui/button.tsx';
import { FieldError } from './components/ui/field-error.tsx';
import { Label } from './components/ui/label.tsx';
import { Textarea } from './components/ui/textarea.tsx';
import { errorProps } from './field-state.ts';
import { useTexts } from './i18n/context.tsx';

/** The instructions editor: the text and the way back to the assembled one only change the draft. */
export function InstructionsEditor({
  text,
  blocked,
  assembled,
  onChange,
}: {
  text: string;
  /** The text is over the limit and is not the one the Profile holds. */
  blocked: boolean;
  assembled: string | undefined;
  onChange: (text: string | undefined) => void;
}) {
  const t = useTexts();
  const id = useId();
  const counterId = useId();
  const errorId = useId();

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{t.profiles.instructions}</Label>
      <Textarea
        id={id}
        value={text}
        rows={6}
        {...errorProps(errorId, blocked, counterId)}
        placeholder={t.profiles.instructionsPlaceholder}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      <p id={counterId} className="text-sm text-(color:--muted-foreground)">
        {t.profiles.characters(text.length, INSTRUCTIONS_LIMIT)}
      </p>
      <FieldError id={errorId}>
        {blocked ? t.profiles.overLimit(INSTRUCTIONS_LIMIT) : undefined}
      </FieldError>
      {text === '' && (
        <div className="flex flex-col gap-1 text-sm">
          <span className="text-(color:--muted-foreground)">
            {t.profiles.assembledLead}
          </span>
          {assembled === undefined ? (
            <p className="text-(color:--muted-foreground)">
              {t.profiles.nothingAssembled}
            </p>
          ) : (
            <pre className="max-h-64 overflow-auto rounded-(--radius) border bg-(color:--background) p-3 mono-inline leading-normal break-words whitespace-pre-wrap">
              {assembled}
            </pre>
          )}
        </div>
      )}
      {text !== '' && (
        <div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onChange(undefined)}
          >
            {t.profiles.useAssembled}
          </Button>
        </div>
      )}
    </div>
  );
}

import { MIN_RELIABLE_SECRET_LENGTH } from '@umcp/contracts';
import { Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import { Button } from './components/ui/button.tsx';
import { FieldHelp } from './components/ui/field-help.tsx';
import { Input } from './components/ui/input.tsx';
import { useTexts } from './i18n/context.tsx';

/**
 * A value being typed. The eye shows what is typed here and nothing else:
 * a value that was sent is never read back (spec section 11.4). A short value
 * is warned about while it is typed, and still saved: the Gateway accepts it.
 */
export function ValueField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const t = useTexts();
  const [shown, setShown] = useState(false);
  const helpId = `${id}-help`;
  const short = value.length > 0 && value.length < MIN_RELIABLE_SECRET_LENGTH;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-1">
        <Input
          id={id}
          className="mono-inline"
          type={shown ? 'text' : 'password'}
          autoComplete="off"
          spellCheck={false}
          aria-label={label}
          aria-describedby={helpId}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={shown ? t.secrets.hideValue : t.secrets.showValue}
          aria-pressed={shown}
          onClick={() => setShown(!shown)}
        >
          {shown ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
        </Button>
      </div>
      <FieldHelp id={helpId} warning={short}>
        {short
          ? t.secrets.shortValue
          : t.secrets.valueHelp(MIN_RELIABLE_SECRET_LENGTH)}
      </FieldHelp>
    </div>
  );
}

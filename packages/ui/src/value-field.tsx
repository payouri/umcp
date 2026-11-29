import { Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import { Button } from './components/ui/button.tsx';
import { Input } from './components/ui/input.tsx';

/**
 * A value being typed. The eye shows what is typed here and nothing else:
 * a value that was sent is never read back (spec section 11.4).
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
  const [shown, setShown] = useState(false);
  return (
    <div className="flex gap-1">
      <Input
        id={id}
        className="mono-inline"
        type={shown ? 'text' : 'password'}
        autoComplete="off"
        spellCheck={false}
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label={
          shown ? 'Masquer la valeur saisie' : 'Afficher la valeur saisie'
        }
        aria-pressed={shown}
        onClick={() => setShown(!shown)}
      >
        {shown ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
      </Button>
    </div>
  );
}

import { useEffect, useRef } from 'react';
import { Checkbox } from './components/ui/checkbox.tsx';
import type { GroupState } from './profiles-model.ts';

/** The tri-state box of a group of tools: mixed when only some show. */
export function MixedCheckbox({
  state,
  label,
  className,
  onToggle,
}: {
  state: GroupState;
  label: string;
  className?: string;
  /** With every tool shown it hides them all, else it shows them all. */
  onToggle: (visible: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === 'mixed';
  }, [state]);
  return (
    <Checkbox
      ref={ref}
      aria-label={label}
      className={className}
      checked={state === 'all'}
      onChange={() => onToggle(state !== 'all')}
    />
  );
}

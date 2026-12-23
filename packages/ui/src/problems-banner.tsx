import type { Problem } from '@umcp/contracts';
import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'wouter';
import { Alert } from './components/ui/alert.tsx';
import { useGuardedLink } from './leave-guard.tsx';
import { cn } from './lib/utils.ts';
import { carrierLabel, problemText } from './problem-text.ts';
import { problemKey, type StateOf, stateShown } from './problems-model.ts';
import { StateLabel } from './server-list.tsx';

const plural = (count: number, one: string, many: string) =>
  `${count} ${count > 1 ? many : one}`;

/**
 * The global banner: the errors, listed, then the warnings behind their count.
 * A Problem that has a place on screen is a button that goes there. Without a
 * Problem nor an unseen Runtime error, it leaves the content: the header says
 * « Aucun problème ».
 */
export function ProblemsBanner({
  problems,
  unseen,
  stateOf,
  canOpen,
  onOpen,
}: {
  problems: readonly Problem[];
  /** The servers with Runtime errors the operator has not seen yet. */
  unseen: ReadonlyArray<{ name: string; count: number }>;
  stateOf: StateOf;
  canOpen: (problem: Problem) => boolean;
  onOpen: (problem: Problem) => void;
}) {
  if (problems.length === 0 && unseen.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {problems.length > 0 && (
        <ProblemsList
          problems={problems}
          stateOf={stateOf}
          canOpen={canOpen}
          onOpen={onOpen}
        />
      )}
      <UnseenErrors unseen={unseen} />
    </div>
  );
}

function UnseenLink({ name, count }: { name: string; count: number }) {
  const href = `/servers/${encodeURIComponent(name)}`;
  const leave = useGuardedLink(href);
  return (
    <Link href={href} onClick={leave} className="mono-inline underline">
      {name} ({count})
    </Link>
  );
}

/** The count of Runtime errors not seen yet, and the pages where to read them. */
function UnseenErrors({
  unseen,
}: {
  unseen: ReadonlyArray<{ name: string; count: number }>;
}) {
  if (unseen.length === 0) return null;
  const total = unseen.reduce((sum, { count }) => sum + count, 0);
  return (
    <Alert variant="warning" className="flex flex-wrap items-center gap-x-3">
      <span className="font-medium">
        {plural(
          total,
          'erreur d’exécution non vue',
          'erreurs d’exécution non vues',
        )}
      </span>
      <ul className="flex flex-wrap gap-x-3">
        {unseen.map(({ name, count }) => (
          <li key={name}>
            <UnseenLink name={name} count={count} />
          </li>
        ))}
      </ul>
    </Alert>
  );
}

function ProblemItem({
  problem,
  stateOf,
  canOpen,
  onOpen,
}: {
  problem: Problem;
  stateOf: StateOf;
  canOpen: (problem: Problem) => boolean;
  onOpen: (problem: Problem) => void;
}) {
  const state = stateShown(problem, stateOf);
  const text = (
    <>
      <span className="font-medium">{carrierLabel(problem)}</span>{' '}
      {state !== undefined && (
        <>
          <StateLabel state={state} className="mx-1" />{' '}
        </>
      )}
      {problemText(problem)}
    </>
  );
  return (
    <li className="border-t border-(color:--border) wrap-anywhere">
      {canOpen(problem) ? (
        <button
          type="button"
          onClick={() => onOpen(problem)}
          className="focus-ring w-full py-2 pr-4 pl-10 text-left text-sm outline-none transition-colors duration-150 hover:bg-(color:--accent)"
        >
          {text}
        </button>
      ) : (
        <p className="py-2 pr-4 pl-10 text-sm">{text}</p>
      )}
    </li>
  );
}

function ProblemsList({
  problems,
  stateOf,
  canOpen,
  onOpen,
}: {
  problems: readonly Problem[];
  stateOf: StateOf;
  canOpen: (problem: Problem) => boolean;
  onOpen: (problem: Problem) => void;
}) {
  const [open, setOpen] = useState(false);
  const errors = problems.filter(({ severity }) => severity === 'error');
  const warnings = problems.filter(({ severity }) => severity !== 'error');
  const item = (problem: Problem) => (
    <ProblemItem
      key={problemKey(problem)}
      problem={problem}
      stateOf={stateOf}
      canOpen={canOpen}
      onOpen={onOpen}
    />
  );

  return (
    <Alert
      variant={errors.length > 0 ? 'destructive' : 'warning'}
      className="p-0"
    >
      {errors.length > 0 && (
        <>
          <p id="problems-errors-title" className="py-3 pr-4 pl-10 font-medium">
            {plural(errors.length, 'erreur', 'erreurs')}
          </p>
          <ul
            id="problems-errors"
            aria-labelledby="problems-errors-title"
            className="flex flex-col"
          >
            {errors.map(item)}
          </ul>
        </>
      )}
      {warnings.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={open}
            aria-controls="problems-warnings"
            onClick={() => setOpen(!open)}
            className={cn(
              'focus-ring flex w-full items-center gap-2 rounded-(--radius-card) py-3 pr-4 pl-10 text-left font-medium outline-none',
              errors.length > 0 &&
                'rounded-t-none border-t border-(color:--border) py-2 text-sm',
            )}
          >
            {plural(warnings.length, 'avertissement', 'avertissements')}
            <ChevronDown
              className={cn(
                'ml-auto size-4 transition-transform',
                open && 'rotate-180',
              )}
              aria-hidden
            />
          </button>
          {open && (
            <ul id="problems-warnings" className="flex flex-col">
              {warnings.map(item)}
            </ul>
          )}
        </>
      )}
    </Alert>
  );
}

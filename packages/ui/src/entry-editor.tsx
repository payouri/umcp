import {
  entryOptions,
  type Fault,
  looksLikeSecretName,
  type SecretState,
} from '@umcp/contracts';
import { ChevronRight, Eye, EyeOff, Plus, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import { Badge } from './components/ui/badge.tsx';
import { Button } from './components/ui/button.tsx';
import { Checkbox } from './components/ui/checkbox.tsx';
import { Input } from './components/ui/input.tsx';
import { Label } from './components/ui/label.tsx';
import { Switch } from './components/ui/switch.tsx';
import { Textarea } from './components/ui/textarea.tsx';
import {
  type EditorState,
  type EnvLine,
  editJson,
  emptyLine,
  isLikelySecret,
  removeLine,
  setArgs,
  setDisabled,
  setField,
  setLine,
  showForm,
  showJson,
} from './editor-state.ts';
import { errorProps, type FieldState } from './field-state.ts';

const OPTION_LABELS = {
  startupTimeout: 'Délai de démarrage',
  callTimeout: "Délai d'appel",
  idleTimeout: "Délai d'inactivité",
  memoryMax: 'Mémoire maximale',
} as const;

type EntryOption = ReturnType<typeof entryOptions>[number];

/**
 * The hint and placeholder of an option. An entry without its own
 * `idleTimeout` takes the global setting, so that one is shown when set.
 */
export function optionHint(
  option: EntryOption,
  globalIdleTimeout: string | undefined,
): { hint: string; placeholder: string } {
  if (option.key === 'idleTimeout' && globalIdleTimeout !== undefined) {
    return {
      hint: `Par défaut : ${globalIdleTimeout} (réglage global)`,
      placeholder: globalIdleTimeout,
    };
  }
  return option.default === undefined
    ? { hint: 'Sans limite par défaut.', placeholder: '' }
    : { hint: `Par défaut : ${option.default}`, placeholder: option.default };
}

const SECRET_STATE_LABELS: Record<SecretState | 'absent', string> = {
  ok: 'OK',
  orphan: 'OK',
  empty: 'Vide',
  absent: 'Absent',
};

const under = (faults: readonly Fault[], path: string) =>
  faults.filter((f) => f.path === path || f.path.startsWith(`${path}.`));

function FieldErrors({
  faults,
  id,
}: {
  faults: readonly Fault[];
  id?: string;
}) {
  if (faults.length === 0) return null;
  return (
    <ul id={id} className="text-sm text-(color:--destructive)">
      {faults.map((fault) => (
        <li key={`${fault.path}|${fault.message}`}>{fault.message}</li>
      ))}
    </ul>
  );
}

function Field({
  label,
  hint,
  faults,
  children,
}: {
  label: string;
  hint?: string;
  faults: readonly Fault[];
  children: (id: string, field: FieldState) => React.ReactNode;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  const field = errorProps(errorId, faults.length > 0);
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children(id, field)}
      {hint !== undefined && (
        <p className="text-xs text-(color:--muted-foreground)">{hint}</p>
      )}
      <FieldErrors faults={faults} id={errorId} />
    </div>
  );
}

const lineLabel = (line: EnvLine) =>
  line.key === undefined ? line.variable : `${line.variable}.${line.key}`;

function EnvTable({
  state,
  onChange,
  faults,
  secrets,
  onMove,
  moving,
}: {
  state: EditorState;
  onChange: (state: EditorState) => void;
  faults: readonly Fault[];
  secrets: ReadonlyMap<string, SecretState> | undefined;
  onMove?: (lineId: number) => void;
  moving: (lineId: number) => boolean;
}) {
  const [revealed, setRevealed] = useState<ReadonlySet<number>>(new Set());
  const toggle = (id: number) =>
    setRevealed((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <div className="flex flex-col gap-3">
      {state.env.length === 0 && (
        <p className="text-sm text-(color:--muted-foreground)">
          Aucune variable d'environnement.
        </p>
      )}
      <ul className="flex flex-col gap-3">
        {state.env.map((line) => {
          const label = lineLabel(line);
          const masked =
            (line.secret || looksLikeSecretName(line.variable)) &&
            !revealed.has(line.id);
          const canReveal = !line.stored;
          const secretState =
            line.reference === undefined || secrets === undefined
              ? undefined
              : (secrets.get(line.reference) ?? 'absent');
          const lineFaults = under(faults, `env.${label}`);
          const lineErrorId = `env-${line.id}-error`;
          const lineField = errorProps(lineErrorId, lineFaults.length > 0);
          return (
            <li
              key={line.id}
              className="flex flex-col gap-2 rounded-(--radius-card) border p-3"
            >
              <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                {line.key === undefined ? (
                  <Input
                    {...lineField}
                    className="mono-inline"
                    aria-label="Nom de la variable"
                    placeholder="NOM"
                    value={line.variable}
                    onChange={(e) =>
                      onChange(
                        setLine(state, line.id, { variable: e.target.value }),
                      )
                    }
                  />
                ) : (
                  <span className="self-center mono-inline font-medium">
                    {label}
                  </span>
                )}
                <div className="flex items-center gap-2">
                  <Input
                    {...lineField}
                    className="mono-inline"
                    aria-label={`Valeur de ${label}`}
                    type={masked ? 'password' : 'text'}
                    autoComplete="off"
                    placeholder={
                      line.reference === undefined
                        ? line.fill
                          ? 'À remplir'
                          : 'Valeur'
                        : `Dans le Coffre (${line.reference}). Laisser vide pour la garder.`
                    }
                    value={line.value}
                    onChange={(e) =>
                      onChange(
                        setLine(state, line.id, { value: e.target.value }),
                      )
                    }
                  />
                  {canReveal && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`${revealed.has(line.id) ? 'Masquer' : 'Révéler'} la valeur de ${label}`}
                      aria-pressed={revealed.has(line.id)}
                      onClick={() => toggle(line.id)}
                    >
                      {revealed.has(line.id) ? (
                        <EyeOff aria-hidden />
                      ) : (
                        <Eye aria-hidden />
                      )}
                    </Button>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <Checkbox
                  checked={line.secret}
                  onChange={(e) =>
                    onChange(
                      setLine(state, line.id, { secret: e.target.checked }),
                    )
                  }
                  label={
                    <>
                      Secret
                      <span className="sr-only"> {label}</span>
                    </>
                  }
                />
                {secretState !== undefined && (
                  <Badge
                    variant={
                      secretState === 'ok' || secretState === 'orphan'
                        ? 'success'
                        : 'warning'
                    }
                  >
                    {SECRET_STATE_LABELS[secretState]}
                  </Badge>
                )}
                {line.fill && <Badge variant="warning">À remplir</Badge>}
                {isLikelySecret(line) && (
                  <>
                    <Badge variant="warning">Secret probable en clair</Badge>
                    {onMove !== undefined && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        working={moving(line.id)}
                        onClick={() => onMove(line.id)}
                      >
                        Déplacer dans le Coffre
                      </Button>
                    )}
                  </>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="ml-auto"
                  aria-label={`Supprimer ${label}`}
                  onClick={() => onChange(removeLine(state, line.id))}
                >
                  <Trash2 aria-hidden />
                </Button>
              </div>
              <FieldErrors faults={lineFaults} id={lineErrorId} />
            </li>
          );
        })}
      </ul>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="self-start"
        onClick={() => onChange({ ...state, env: [...state.env, emptyLine()] })}
      >
        <Plus aria-hidden />
        Ajouter une variable
      </Button>
    </div>
  );
}

function stringField(draft: Record<string, unknown>, key: string): string {
  const value = draft[key];
  return typeof value === 'string' ? value : '';
}

const FORM_PATHS = [
  'command',
  'args',
  'disabled',
  'name',
  'env',
  ...entryOptions().map((o) => o.key),
];

/**
 * The delays and the memory limit, folded away until they matter: open from
 * the start when one has a value, and open as soon as an error lands on one.
 */
function AdvancedSettings({
  state,
  onChange,
  faults,
  globalIdleTimeout,
}: {
  state: EditorState;
  onChange: (state: EditorState) => void;
  faults: readonly Fault[];
  globalIdleTimeout?: string;
}) {
  const options = entryOptions();
  const hasValue = options.some((o) => stringField(state.draft, o.key) !== '');
  const hasFault = options.some((o) => under(faults, o.key).length > 0);
  const [open, setOpen] = useState(hasValue || hasFault);
  const [faulted, setFaulted] = useState(hasFault);
  if (hasFault !== faulted) {
    setFaulted(hasFault);
    if (hasFault) setOpen(true);
  }
  return (
    <details
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      className="group"
    >
      <summary className="flex w-fit cursor-pointer items-center gap-1.5 rounded-(--radius) text-sm font-medium outline-none focus-ring">
        <ChevronRight
          aria-hidden
          className="size-4 transition-transform duration-150 group-open:rotate-90 motion-reduce:transition-none"
        />
        Réglages avancés
      </summary>
      <div className="mt-5 flex flex-col gap-5">
        {options.map((option) => {
          const { hint, placeholder } = optionHint(option, globalIdleTimeout);
          return (
            <Field
              key={option.key}
              label={OPTION_LABELS[option.key]}
              hint={hint}
              faults={under(faults, option.key)}
            >
              {(id, field) => (
                <Input
                  id={id}
                  {...field}
                  className="mono-inline"
                  placeholder={placeholder}
                  value={stringField(state.draft, option.key)}
                  onChange={(e) =>
                    onChange(setField(state, option.key, e.target.value))
                  }
                />
              )}
            </Field>
          );
        })}
      </div>
    </details>
  );
}

export function EntryEditor({
  state,
  onChange,
  faults,
  secrets,
  nameLocked,
  onMove,
  moving = () => false,
  globalIdleTimeout,
}: {
  state: EditorState;
  onChange: (state: EditorState) => void;
  faults: readonly Fault[];
  secrets: ReadonlyMap<string, SecretState> | undefined;
  nameLocked: boolean;
  /** Moves the plain values to the Coffre, from the button of the line `lineId`. */
  onMove?: (lineId: number) => void;
  /** The move started from the line `lineId` is running: its button shows the spinner. */
  moving?: (lineId: number) => boolean;
  /** `settings.idleTimeout`, when the Config sets it. */
  globalIdleTimeout?: string;
}) {
  const json = state.mode === 'json';
  const disabledId = useId();
  const args = Array.isArray(state.draft.args)
    ? state.draft.args.filter((a) => typeof a === 'string').join('\n')
    : '';
  const stray = faults.filter((f) => {
    const head = f.path.split('.')[0] ?? '';
    return json
      ? head !== 'name' && head !== 'env'
      : !FORM_PATHS.includes(head);
  });

  return (
    <div className="flex flex-col gap-5">
      <Field label="Nom" faults={under(faults, 'name')}>
        {(id, field) => (
          <Input
            id={id}
            {...field}
            className="mono-inline"
            value={state.name}
            readOnly={nameLocked}
            onChange={(e) => onChange({ ...state, name: e.target.value })}
          />
        )}
      </Field>

      <div className="flex items-center justify-between gap-3">
        <h3 className="font-medium">Entrée</h3>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange(json ? showForm(state) : showJson(state))}
        >
          {json ? 'Afficher le formulaire' : 'Afficher le JSON brut'}
        </Button>
      </div>

      {json ? (
        <Field label="JSON de l'entrée, sans env" faults={[]}>
          {(id) => (
            <>
              <Textarea
                id={id}
                {...errorProps(`${id}-error`, state.jsonError !== undefined)}
                rows={12}
                spellCheck={false}
                value={state.jsonText}
                onChange={(e) => onChange(editJson(state, e.target.value))}
              />
              {state.jsonError !== undefined && (
                <p
                  id={`${id}-error`}
                  role="alert"
                  className="text-sm text-(color:--destructive)"
                >
                  {state.jsonError}
                </p>
              )}
            </>
          )}
        </Field>
      ) : (
        <>
          <Field label="Commande" faults={under(faults, 'command')}>
            {(id, field) => (
              <Input
                id={id}
                {...field}
                className="mono-inline"
                value={stringField(state.draft, 'command')}
                onChange={(e) =>
                  onChange(setField(state, 'command', e.target.value))
                }
              />
            )}
          </Field>
          <Field
            label="Arguments"
            hint="Un argument par ligne."
            faults={under(faults, 'args')}
          >
            {(id, field) => (
              <Textarea
                id={id}
                {...field}
                rows={4}
                spellCheck={false}
                value={args}
                onChange={(e) => onChange(setArgs(state, e.target.value))}
              />
            )}
          </Field>
          <AdvancedSettings
            state={state}
            onChange={onChange}
            faults={faults}
            globalIdleTimeout={globalIdleTimeout}
          />
          <div className="flex items-center gap-3">
            <Switch
              id={disabledId}
              checked={state.draft.disabled === true}
              aria-label="Désactivée"
              onCheckedChange={(checked) =>
                onChange(setDisabled(state, checked))
              }
            />
            <Label htmlFor={disabledId}>
              Désactivée (par défaut : activée)
            </Label>
          </div>
        </>
      )}
      <FieldErrors faults={stray} />

      <div className="flex flex-col gap-3">
        <h3 className="font-medium">Variables d'environnement</h3>
        <EnvTable
          state={state}
          onChange={onChange}
          faults={faults}
          secrets={secrets}
          onMove={onMove}
          moving={moving}
        />
      </div>
    </div>
  );
}

import {
  entryOptions,
  type Fault,
  looksLikeSecretName,
  SECRET_NAME_PATTERN,
  secretNameFor,
  type SecretState,
} from '@umcp/contracts';
import { ChevronRight, Eye, EyeOff, Plus, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import { Badge } from './components/ui/badge.tsx';
import { Button } from './components/ui/button.tsx';
import { Checkbox } from './components/ui/checkbox.tsx';
import { FieldError } from './components/ui/field-error.tsx';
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
import { describeFault } from './fault-text.ts';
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

function FaultList({ faults }: { faults: readonly Fault[] }) {
  return (
    <ul>
      {faults.map((fault) => (
        <li key={`${fault.path}|${fault.message}`}>
          {describeFault(fault.path, fault.message)}
        </li>
      ))}
    </ul>
  );
}

/** The faults no field carries: sending leads to the list itself (`useErrorFocus`). */
function StrayFaults({ faults }: { faults: readonly Fault[] }) {
  if (faults.length === 0) return null;
  return (
    <div
      role="alert"
      data-error-list
      tabIndex={-1}
      className="focus-ring rounded-(--radius) text-sm text-(color:--destructive) outline-none"
    >
      <FaultList faults={faults} />
    </div>
  );
}

function FieldErrors({ faults, id }: { faults: readonly Fault[]; id: string }) {
  if (faults.length === 0) return null;
  return (
    <div id={id} role="alert" className="text-sm text-(color:--destructive)">
      <FaultList faults={faults} />
    </div>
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

/** Whether the fault of a line comes from its name, and not from its value. */
const misnamed = (line: EnvLine, server: string, env: readonly EnvLine[]) =>
  line.variable === '' ||
  env.some(
    (other) => other.id !== line.id && lineLabel(other) === lineLabel(line),
  ) ||
  (line.secret &&
    !SECRET_NAME_PATTERN.test(line.reference ?? secretNameFor(server, line)));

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
          // An empty name has no path of its own: its fault is on `env`.
          const lineFaults =
            line.variable === ''
              ? faults.filter(({ path }) => path === 'env')
              : under(faults, `env.${label}`);
          const lineErrorId = `env-${line.id}-error`;
          const storedId =
            line.reference === undefined ? undefined : `env-${line.id}-stored`;
          const nameAtFault =
            line.key === undefined && misnamed(line, state.name, state.env);
          const field = (atFault: boolean) =>
            errorProps(lineErrorId, atFault && lineFaults.length > 0);
          const valueField = errorProps(
            lineErrorId,
            !nameAtFault && lineFaults.length > 0,
            storedId,
          );
          return (
            <li
              key={line.id}
              className="flex flex-col gap-2 rounded-(--radius-card) border p-3"
            >
              <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                {line.key === undefined ? (
                  <Input
                    {...field(nameAtFault)}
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
                    {...valueField}
                    className="mono-inline"
                    aria-label={`Valeur de ${label}`}
                    type={masked ? 'password' : 'text'}
                    autoComplete="off"
                    placeholder={
                      line.reference !== undefined
                        ? undefined
                        : line.fill
                          ? 'À remplir'
                          : 'Valeur'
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
              {line.reference !== undefined && (
                <p
                  id={storedId}
                  className="text-xs break-words text-(color:--muted-foreground)"
                >
                  Chiffrée dans le Coffre (
                  <span className="mono-inline break-all">
                    {line.reference}
                  </span>
                  ). Laisser vide pour la garder.
                </p>
              )}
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

/** The paths a field of the form shows; the Switch of `disabled` shows none. */
const FORM_PATHS = [
  'command',
  'args',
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
  const disabledHelpId = useId();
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
        <h2 className="font-medium">Entrée</h2>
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
              <FieldError id={`${id}-error`}>{state.jsonError}</FieldError>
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
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-3">
              <Switch
                id={disabledId}
                checked={state.draft.disabled !== true}
                aria-label="Activée"
                aria-describedby={disabledHelpId}
                onCheckedChange={(checked) =>
                  onChange(setDisabled(state, !checked))
                }
              />
              <Label htmlFor={disabledId}>Activée</Label>
            </div>
            <p
              id={disabledHelpId}
              className="text-xs text-(color:--muted-foreground)"
            >
              Éteint, le Gateway ne lance pas ce serveur et n'expose aucun de
              ses tools.
            </p>
          </div>
        </>
      )}
      <StrayFaults faults={stray} />

      <div className="flex flex-col gap-3">
        <h2 className="font-medium">Variables d'environnement</h2>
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

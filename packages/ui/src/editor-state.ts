import {
  type EntryOptionKey,
  type EnvRow,
  type Fault,
  looksLikeSecretName,
  type Planned,
  planEntry,
  ValidationErrorSchema,
} from '@umcp/contracts';

/** A row of the `env` table, with what the editor needs to draw it. */
export interface EnvLine extends EnvRow {
  id: number;
  /** The value came from the file as plaintext: it stays masked and has no eye. */
  stored: boolean;
}

export interface EditorState {
  name: string;
  /** The entry without `env`: the form edits it, and so does the JSON view. */
  draft: Record<string, unknown>;
  env: EnvLine[];
  mode: 'form' | 'json';
  jsonText: string;
  jsonError?: string;
}

let nextId = 0;

export function lineOf(row: EnvRow, stored: boolean): EnvLine {
  nextId += 1;
  return { ...row, id: nextId, stored };
}

export const emptyLine = (): EnvLine =>
  lineOf({ variable: '', value: '', secret: false, fill: false }, false);

export const stringify = (draft: Record<string, unknown>) =>
  JSON.stringify(draft, null, 2);

export function initialState(input: {
  name: string;
  draft: Record<string, unknown>;
  rows: EnvRow[];
  /** The rows come from the file, not from a paste. */
  stored: boolean;
  json?: boolean;
}): EditorState {
  return {
    name: input.name,
    draft: input.draft,
    env: input.rows.map((row) =>
      lineOf(row, input.stored && row.reference === undefined),
    ),
    mode: input.json === true ? 'json' : 'form',
    jsonText: stringify(input.draft),
  };
}

/** The JSON view edits the draft as the operator types, as long as it parses. */
export function editJson(state: EditorState, text: string): EditorState {
  const next = { ...state, jsonText: text };
  try {
    const parsed: unknown = JSON.parse(text);
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return { ...next, jsonError: 'Le JSON doit être un objet.' };
    }
    if ('env' in parsed) {
      return {
        ...next,
        jsonError:
          "`env` ne s'écrit pas dans le JSON : utilisez le tableau des variables.",
      };
    }
    return { ...next, draft: { ...parsed }, jsonError: undefined };
  } catch (error) {
    return {
      ...next,
      jsonError: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Back to the form: only possible when the JSON in the box is the draft. */
export function showForm(state: EditorState): EditorState {
  return state.jsonError === undefined ? { ...state, mode: 'form' } : state;
}

export const showJson = (state: EditorState): EditorState => ({
  ...state,
  mode: 'json',
  jsonText: stringify(state.draft),
  jsonError: undefined,
});

/** Sets an option, or removes its key when the text is empty: only edits are written. */
export function setField(
  state: EditorState,
  key: EntryOptionKey | 'command',
  text: string,
): EditorState {
  const { [key]: _removed, ...rest } = state.draft;
  const draft = text === '' ? rest : { ...rest, [key]: text };
  return { ...state, draft, jsonText: stringify(draft) };
}

export function setArgs(state: EditorState, text: string): EditorState {
  const { args: _removed, ...rest } = state.draft;
  const draft = text === '' ? rest : { ...rest, args: text.split('\n') };
  return { ...state, draft, jsonText: stringify(draft) };
}

/** `disabled` is written when true and removed otherwise, never `false`. */
export function setDisabled(state: EditorState, disabled: boolean) {
  const { disabled: _removed, ...rest } = state.draft;
  const draft = disabled ? { ...rest, disabled: true } : rest;
  return { ...state, draft, jsonText: stringify(draft) };
}

export function setLine(
  state: EditorState,
  id: number,
  change: Partial<EnvRow>,
): EditorState {
  return {
    ...state,
    env: state.env.map((line) => {
      if (line.id !== id) return line;
      const edited = 'value' in change || 'variable' in change;
      return { ...line, ...change, stored: edited ? false : line.stored };
    }),
  };
}

export const removeLine = (state: EditorState, id: number): EditorState => ({
  ...state,
  env: state.env.filter((line) => line.id !== id),
});

/** A plaintext value from the file whose name looks like a secret. */
export const isLikelySecret = (line: EnvLine) =>
  line.stored &&
  line.reference === undefined &&
  looksLikeSecretName(line.variable);

/** Blank args lines are typing leftovers, not arguments. */
export function tidy(draft: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(draft.args)) return draft;
  const args = draft.args.filter((arg) => arg !== '');
  const { args: _removed, ...rest } = draft;
  return args.length === 0 ? rest : { ...rest, args };
}

export function plan(state: EditorState): Planned {
  const planned = planEntry(state.name, tidy(state.draft), state.env);
  if (state.jsonError !== undefined) {
    planned.faults.push({ path: '', message: state.jsonError });
  }
  return planned;
}

/** The faults the 422 reports, with the `entry.` prefix of a POST body removed. */
export function faultsOfBody(body: unknown): Fault[] {
  const parsed = ValidationErrorSchema.safeParse(body);
  if (!parsed.success) return [];
  return parsed.data.errors.map(({ path, message }) => ({
    path: path.replace(/^entry\.?/, ''),
    message,
  }));
}

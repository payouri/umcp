import { SERVER_NAME_PATTERN, ServerEntrySchema } from './schema.ts';
import {
  type EnvValue,
  looksLikeSecretName,
  SECRET_NAME_PATTERN,
  secretRefName,
  secretUseFaults,
} from './secrets.ts';

/**
 * One line of the `env` table of the entry editor. A variable whose value is
 * an object gives one row per key.
 */
export interface EnvRow {
  variable: string;
  /** The key inside an object value. */
  key?: string;
  /** What the operator typed or pasted, plaintext. Empty for a reference nobody retyped. */
  value: string;
  /** The Secret the stored value points at, when it is a whole `${secret:<name>}`. */
  reference?: string;
  /** The value goes to the Vault and the file keeps a reference. */
  secret: boolean;
  /** A pasted `${VAR}` without a default: the operator fills it in, or deletes the row. */
  fill: boolean;
}

/** A path and a reason, as the API's 422 reports them. */
export interface Fault {
  path: string;
  message: string;
}

/** An entry as pasted: `env` apart, because it never travels as JSON. */
export interface PastedEntry {
  name: string;
  draft: Record<string, unknown>;
  env: EnvRow[];
  warnings: string[];
}

export type PasteResult =
  | { ok: true; entries: PastedEntry[] }
  | { ok: false; error: string };

const VARIABLE = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A name the entry rule accepts, as close as possible to the one given. */
export function suggestName(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 32)
    .replace(/-+$/, '');
}

/**
 * `${VAR:-default}` becomes the default, `${VAR}` has nothing to become and
 * asks to be filled (spec section 10.3).
 */
export function convertVariables(text: string): {
  value: string;
  fill: boolean;
} {
  let fill = false;
  const value = text.replace(
    VARIABLE,
    (_, _name: string, fallback: string | undefined) => {
      if (fallback === undefined) fill = true;
      return fallback ?? '';
    },
  );
  return { value, fill };
}

/** Whether a text holds a `${VAR}` or `${VAR:-default}`. */
export function usesVariable(text: string): boolean {
  return new RegExp(VARIABLE.source).test(text);
}

export function envRowsOf(
  env: Readonly<Record<string, EnvValue>>,
  options: { pasted: boolean },
): EnvRow[] {
  const rows: EnvRow[] = [];
  for (const [variable, raw] of Object.entries(env)) {
    const parts: [string | undefined, string][] =
      typeof raw === 'string' ? [[undefined, raw]] : Object.entries(raw);
    for (const [key, text] of parts) {
      const at = key === undefined ? { variable } : { variable, key };
      const reference = secretRefName(text);
      if (reference !== undefined) {
        rows.push({ ...at, value: '', reference, secret: true, fill: false });
        continue;
      }
      if (!options.pasted) {
        rows.push({ ...at, value: text, secret: false, fill: false });
        continue;
      }
      const { value, fill } = convertVariables(text);
      if (value === '' && !fill && text !== '') continue;
      rows.push({
        ...at,
        value,
        secret: looksLikeSecretName(variable),
        fill,
      });
    }
  }
  return rows;
}

function envOf(value: unknown): Record<string, EnvValue> | undefined {
  if (!isRecord(value)) return undefined;
  const env: Record<string, EnvValue> = {};
  for (const [variable, raw] of Object.entries(value)) {
    if (typeof raw === 'string') {
      env[variable] = raw;
    } else if (
      isRecord(raw) &&
      Object.values(raw).every((v) => typeof v === 'string')
    ) {
      env[variable] = Object.fromEntries(
        Object.entries(raw).map(([key, v]) => [key, String(v)]),
      );
    } else {
      return undefined;
    }
  }
  return env;
}

/** Splits a stored entry into the part the JSON view shows and the `env` rows. */
export function splitEntry(
  stored: Readonly<Record<string, unknown>>,
  options: { pasted: boolean },
): { draft: Record<string, unknown>; env: EnvRow[] } | { error: string } {
  const { env: rawEnv, ...draft } = stored;
  if (rawEnv === undefined) return { draft, env: [] };
  const env = envOf(rawEnv);
  if (env === undefined) {
    return {
      error:
        "`env` n'est pas un objet de textes ou d'objets de textes : réparez-le à la main dans le fichier.",
    };
  }
  return { draft, env: envRowsOf(env, options) };
}

function entriesOf(root: Record<string, unknown>): [string, unknown][] {
  if (isRecord(root.mcpServers)) return Object.entries(root.mcpServers);
  if (typeof root.command === 'string') return [['', root]];
  return Object.entries(root);
}

/**
 * Reads what an operator pasted: a `mcpServers` block, a bare map of entries,
 * or one entry. `${VAR}` are converted, a name out of the rule is corrected,
 * and `${VAR}` left in `args` is reported.
 */
export function parsePaste(text: string): PasteResult {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      error: `JSON illisible : ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (!isRecord(root)) {
    return { ok: false, error: 'Le collage doit être un objet JSON.' };
  }
  const found = entriesOf(root);
  if (found.length === 0) {
    return { ok: false, error: 'Aucune entrée dans le collage.' };
  }
  const entries: PastedEntry[] = [];
  for (const [rawName, value] of found) {
    if (!isRecord(value)) {
      return {
        ok: false,
        error: `L'entrée « ${rawName} » n'est pas un objet.`,
      };
    }
    if (
      (value.type !== undefined && value.type !== 'stdio') ||
      (value.command !== undefined && typeof value.command !== 'string') ||
      (value.command === undefined && value.url !== undefined)
    ) {
      return {
        ok: false,
        error: `Entrée « ${rawName} » : seuls les serveurs lancés par une commande (stdio) sont pris en charge.`,
      };
    }
    const split = splitEntry(value, { pasted: true });
    if ('error' in split) {
      return { ok: false, error: `Entrée « ${rawName} » : ${split.error}` };
    }
    const name = SERVER_NAME_PATTERN.test(rawName)
      ? rawName
      : suggestName(rawName);
    const warnings: string[] = [];
    if (name !== rawName && rawName !== '') {
      warnings.push(
        `Le nom « ${rawName} » ne suit pas la règle des noms : « ${name} » est proposé.`,
      );
    }
    const args = Array.isArray(split.draft.args) ? split.draft.args : [];
    for (const [index, arg] of args.entries()) {
      if (typeof arg === 'string' && usesVariable(arg)) {
        warnings.push(
          `args.${index} contient une variable \${…} : le Gateway la remplace depuis l'env du serveur, pas depuis le sien.`,
        );
      }
    }
    entries.push({ name, draft: split.draft, env: split.env, warnings });
  }
  return { ok: true, entries };
}

/** The Secret an `env` row that goes to the Vault is stored under. */
export function secretNameFor(server: string, row: EnvRow): string {
  return [server, row.variable, row.key].filter(Boolean).join('/');
}

export interface Planned {
  /** The entry to write: `env` holds references where a value goes to the Vault. */
  entry: Record<string, unknown>;
  /** The values to write to the Vault before the entry. */
  secrets: { name: string; value: string }[];
  faults: Fault[];
}

function planEnv(server: string, rows: readonly EnvRow[]) {
  const env: Record<string, EnvValue> = {};
  const secrets: { name: string; value: string }[] = [];
  const faults: Fault[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const path = ['env', row.variable, row.key].filter(Boolean).join('.');
    if (row.variable === '') {
      faults.push({ path: 'env', message: 'un nom de variable est vide' });
      continue;
    }
    if (seen.has(path) || (row.key === undefined && path in env)) {
      faults.push({ path, message: 'variable en double' });
      continue;
    }
    seen.add(path);
    let text: string;
    if (row.secret) {
      const name = row.reference ?? secretNameFor(server, row);
      if (!SECRET_NAME_PATTERN.test(name)) {
        faults.push({
          path,
          message: `« ${name} » n'est pas un nom de Secret valide`,
        });
        continue;
      }
      if (row.reference === undefined && row.value === '') {
        faults.push({ path, message: 'valeur à remplir pour le Coffre' });
        continue;
      }
      if (row.value !== '') secrets.push({ name, value: row.value });
      text = `\${secret:${name}}`;
    } else {
      if (row.fill && row.value === '') {
        faults.push({
          path,
          message: 'valeur à remplir, ou ligne à supprimer',
        });
        continue;
      }
      if (row.reference !== undefined && row.value === '') {
        faults.push({ path, message: 'saisissez la valeur en clair' });
        continue;
      }
      text = row.value;
    }
    if (row.key === undefined) {
      env[row.variable] = text;
    } else {
      const current = env[row.variable];
      env[row.variable] = {
        ...(typeof current === 'object' ? current : {}),
        [row.key]: text,
      };
    }
  }
  return { env, secrets, faults };
}

function splitFault(text: string): Fault {
  const at = text.indexOf(': ');
  return at === -1
    ? { path: '', message: text }
    : { path: text.slice(0, at), message: text.slice(at + 2) };
}

/**
 * Everything the client can know before it sends: the entry assembled from the
 * JSON view and the `env` table, the values for the Vault, and each fault. The
 * server validates again.
 */
export function planEntry(
  server: string,
  draft: Readonly<Record<string, unknown>>,
  rows: readonly EnvRow[],
): Planned {
  const { env, secrets, faults } = planEnv(server, rows);
  const entry: Record<string, unknown> = { ...draft };
  if (Object.keys(env).length > 0) entry.env = env;
  const all = [...faults];
  if (!SERVER_NAME_PATTERN.test(server)) {
    all.push({
      path: 'name',
      message: 'lettres minuscules, chiffres et « - », 32 caractères au plus',
    });
  }
  const parsed = ServerEntrySchema.safeParse(entry);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      all.push({ path: issue.path.join('.'), message: issue.message });
    }
  } else {
    all.push(...secretUseFaults(parsed.data).map(splitFault));
  }
  return { entry, secrets, faults: all };
}

/** The options of the editor, from the shared schema: key, description and default. */
export const ENTRY_OPTION_KEYS = [
  'startupTimeout',
  'callTimeout',
  'idleTimeout',
  'memoryMax',
] as const;

export type EntryOptionKey = (typeof ENTRY_OPTION_KEYS)[number];

export function entryOptions(): {
  key: EntryOptionKey;
  description: string;
  default: string | undefined;
}[] {
  return ENTRY_OPTION_KEYS.map((key) => {
    const meta = ServerEntrySchema.shape[key].meta();
    const fallback = meta?.default;
    return {
      key,
      description:
        typeof meta?.description === 'string' ? meta.description : '',
      default: typeof fallback === 'string' ? fallback : undefined,
    };
  });
}

import {
  entryNature,
  TOOL_NATURES,
  type ToolEntry,
  type ToolNature,
  VERB_NATURE,
} from './profiles-model.ts';

/** The verbs that start a name without telling the tool's nature. */
const PLAIN_VERBS =
  'add aggregate analyze audit cancel check correlate count diagnose disable enable evaluate explain export find generate install manage profile query remediate rename restart suggest trace validate';
const VERBS = new Set([...VERB_NATURE.keys(), ...PLAIN_VERBS.split(' ')]);

/** A tool in the matrix, under what its name says it does to the row's object. */
export interface MatrixCell {
  entry: ToolEntry;
  action: string;
}

export interface MatrixRow {
  /** Undefined for the row of the tools that share their object with no other. */
  object: string | undefined;
  cells: Partial<Record<ToolNature, MatrixCell[]>>;
  entries: ToolEntry[];
}

interface ParsedName {
  entry: ToolEntry;
  words: string[];
  /** How many words lead the name as a verb; none when it starts by its object. */
  verbs: number;
  action: string[];
  /** The words after the action, in the singular: they place the tool. */
  object: string[];
}

/** `branches`, `boxes`, `statuses`, but neither `caches` nor `databases`. */
const PLURAL_IN_ES = /([^a]ch|sh|x|ss|tus)es$/;

const singular = (word: string) => {
  if (word.length <= 3 || /(ss|is|us)$/.test(word)) return word;
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (PLURAL_IN_ES.test(word)) return word.slice(0, -2);
  return word.endsWith('s') ? word.slice(0, -1) : word;
};

/**
 * `list_application_envs` is `list` on `application env`. With no verb first,
 * the first word is the object: `pg_info` is `info` on `pg`. The name is read
 * after its server's prefix, which some servers write themselves.
 */
function parseName(server: string, entry: ToolEntry): ParsedName {
  const words = entry.exposed
    .slice(`${server}_`.length)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const [first = entry.tool, second] = words;
  const verbs = VERBS.has(first)
    ? 1
    : first === 'bulk' && second !== undefined && VERBS.has(second)
      ? 2
      : 0;
  if (verbs === 0 || words.length === verbs) {
    return {
      entry,
      words,
      verbs: 0,
      action: words.slice(1),
      object: [first],
    };
  }
  return {
    entry,
    words,
    verbs,
    action: words.slice(0, verbs),
    object: words.slice(verbs).map(singular),
  };
}

const indexOfWords = (words: string[], part: string[]) =>
  words.findIndex((_, at) =>
    part.every((word, index) => words[at + index] === word),
  );

const endsWithWords = (words: string[], end: string[]) =>
  words.length > end.length &&
  end.every((word, index) => words[words.length - end.length + index] === word);

function countBy(keys: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  return counts;
}

/** Finds the row of a tool, given every name of the server. */
function placeAmong(parsed: readonly ParsedName[]) {
  const objects = countBy(parsed.map(({ object }) => object.join(' ')));
  const families = countBy(parsed.map(({ object }) => object[0] ?? ''));
  const shared = [...objects]
    .filter(([, count]) => count > 1)
    .map(([object]) => object.split(' '))
    .sort((a, b) => b.length - a.length);

  return ({ object }: ParsedName): string[] | undefined => {
    if ((objects.get(object.join(' ')) ?? 0) > 1) return object;
    const first = object[0] ?? '';
    const family = families.get(first) ?? 0;
    return (
      shared.find((row) => indexOfWords(object, row) === 0) ??
      shared.find((row) => endsWithWords(object, row)) ??
      (family > 2 ? [first] : undefined) ??
      shared.find((row) => indexOfWords(object, row) > 0) ??
      (family > 1 ? [first] : undefined)
    );
  };
}

/** The words of the name that its row does not say already. */
function actionIn(
  { words, verbs, action, object }: ParsedName,
  row: string[],
): string[] {
  if (verbs === 0) return action;
  const start = indexOfWords(object, row);
  const at =
    start > 0 && endsWithWords(object, row)
      ? object.length - row.length
      : start;
  const named = words.slice(verbs);
  return [...action, ...named.slice(0, at), ...named.slice(at + row.length)];
}

/** The cells of one box: those that would read the same (`get_user`, `get_users`) take their whole name. */
function toldApart(
  cells: readonly MatrixCell[],
  wholeName: (entry: ToolEntry) => string,
): MatrixCell[] {
  const actions = countBy(cells.map(({ action }) => action));
  return cells.map((cell) =>
    (actions.get(cell.action) ?? 0) > 1
      ? { ...cell, action: wholeName(cell.entry) }
      : cell,
  );
}

/**
 * The tools of a server by the object their names speak of, in alphabetical
 * order. An object only one tool names joins the nearest one several tools
 * share (`create_dockerfile_application` goes to `application`), and what set
 * it apart moves to its action. A reading of the names, like `toolNature`:
 * what no other tool resembles ends in a last row without object.
 */
export function toolMatrix(
  server: string,
  entries: readonly ToolEntry[],
): MatrixRow[] {
  const parsed = entries.map((entry) => parseName(server, entry));
  const place = placeAmong(parsed);
  const rows = new Map<string | undefined, MatrixRow>();
  for (const name of parsed) {
    const { entry, words } = name;
    const home = place(name);
    const object = home?.join(' ');
    const row = rows.get(object) ?? { object, cells: {}, entries: [] };
    const action = home === undefined ? words : actionIn(name, home);
    const nature = entryNature(server, entry);
    const cell = { entry, action: action.join(' ') || entry.tool };
    row.cells[nature] = [...(row.cells[nature] ?? []), cell];
    row.entries.push(entry);
    rows.set(object, row);
  }
  const names = new Map(parsed.map(({ entry, words }) => [entry, words]));
  const wholeName = (entry: ToolEntry) =>
    names.get(entry)?.join(' ') || entry.tool;
  for (const { cells } of rows.values()) {
    for (const nature of TOOL_NATURES) {
      const box = cells[nature];
      if (box !== undefined) cells[nature] = toldApart(box, wholeName);
    }
  }
  return [...rows.values()].sort((a, b) => {
    if (a.object === undefined) return 1;
    if (b.object === undefined) return -1;
    return a.object.localeCompare(b.object, 'en');
  });
}

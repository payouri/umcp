import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type Manifest = Partial<
  Record<
    | 'dependencies'
    | 'devDependencies'
    | 'peerDependencies'
    | 'optionalDependencies',
    Record<string, string>
  >
>;

export type Rule = { row: string; deps: readonly string[] };

const backticked = (text: string): string[] =>
  [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1] as string);

/**
 * Reads the table "Paquet / Depend de" of spec 3.3: one rule per package named
 * in the left column. The row text is quoted in the failure messages. Names in
 * parentheses, such as `(registry)`, are annotations and not packages.
 */
export function parseSpecTable(markdown: string): Record<string, Rule> {
  const rules: Record<string, Rule> = {};
  let inTable = false;
  for (const line of markdown.split('\n')) {
    if (/^\|\s*Paquet\s*\|\s*Dépend de\s*\|/.test(line)) {
      inTable = true;
      continue;
    }
    if (!inTable) continue;
    if (!line.startsWith('|')) break;
    if (/^\|\s*-+/.test(line)) continue;
    const cells = line.split('|').slice(1, -1);
    const [left, right] = cells;
    if (left === undefined || right === undefined) continue;
    const row = `${left.trim()} | ${right.trim()}`;
    const deps = backticked(right.replace(/\([^)]*\)/g, ''));
    for (const pkg of backticked(left)) rules[pkg] = { row, deps };
  }
  return rules;
}

export const allowedInternal: Record<string, Rule> = parseSpecTable(
  readFileSync(join(import.meta.dir, '..', 'docs', 'spec.md'), 'utf8'),
);

const fields = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
] as const;

export function checkPackage(pkg: string, manifest: Manifest): string[] {
  const rule = allowedInternal[pkg];
  const errors: string[] = [];
  if (!rule) {
    return [
      `${pkg}: paquet absent du tableau de la section 3.3 de docs/spec.md, ajouter sa ligne`,
    ];
  }
  for (const field of fields) {
    for (const [dep, version] of Object.entries(manifest[field] ?? {})) {
      const where = `${pkg}: ${field}.${dep}`;
      if (dep.startsWith('@umcp/')) {
        if (!rule.deps.includes(dep.slice('@umcp/'.length))) {
          errors.push(
            `${where} n'est pas permis par la ligne 3.3 « ${rule.row} »`,
          );
        } else if (version !== 'workspace:*') {
          errors.push(
            `${where} vaut "${version}", une dépendance interne s'écrit "workspace:*" (ligne 3.3 « ${rule.row} »)`,
          );
        }
      } else if (version !== 'catalog:') {
        errors.push(
          `${where} vaut "${version}", une dépendance externe s'écrit "catalog:" et la version s'épingle dans workspaces.catalog (spec 4.5, ligne 3.3 « ${rule.row} »)`,
        );
      }
    }
  }
  return errors;
}

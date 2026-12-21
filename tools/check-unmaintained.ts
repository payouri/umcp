import { readFileSync } from 'node:fs';
import { finishedPackages } from './finished-packages.ts';

export const staleAfterDays = 730;

export type PackageFacts = {
  deprecated: string | undefined;
  lastPublish: Date | undefined;
  githubRepo: string | undefined;
};

export type RepoState = 'active' | 'archived' | 'missing';

export type Finding = { name: string; version: string; reasons: string[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const githubUrl = /github\.com[/:]([^/]+)\/([^/#]+?)(?:\.git)?(?:[/#]|$)/;
const githubShorthand = /^(?:github:)?([\w.-]+)\/([\w.-]+)$/;

export function githubRepoOf(repository: unknown): string | undefined {
  const url = isRecord(repository) ? repository.url : repository;
  if (typeof url !== 'string') return undefined;
  const match = githubUrl.exec(url) ?? githubShorthand.exec(url);
  return match ? `${match[1]}/${match[2]}` : undefined;
}

// `time.modified` moves on any metadata edit, a dist-tag or a deprecation of
// an old version included, so only the dates of the versions themselves count.
function latestVersionDate(time: unknown): Date | undefined {
  if (!isRecord(time)) return undefined;
  let latest: Date | undefined;
  for (const [key, value] of Object.entries(time)) {
    if (key === 'created' || key === 'modified' || typeof value !== 'string')
      continue;
    const date = new Date(value);
    if (!Number.isNaN(date.getTime()) && (!latest || date > latest))
      latest = date;
  }
  return latest;
}

export function readPackument(version: string, body: unknown): PackageFacts {
  if (!isRecord(body)) throw new Error('the registry did not answer an object');
  const versions = isRecord(body.versions) ? body.versions : {};
  const pinned = versions[version];
  const deprecated =
    isRecord(pinned) && typeof pinned.deprecated === 'string'
      ? pinned.deprecated
      : undefined;
  return {
    deprecated,
    lastPublish: latestVersionDate(body.time),
    githubRepo: githubRepoOf(body.repository),
  };
}

export function assess(
  facts: PackageFacts,
  repo: RepoState | undefined,
  now: Date,
  finished = false,
): string[] {
  const reasons: string[] = [];
  if (facts.deprecated !== undefined)
    reasons.push(`version dépréciée : ${facts.deprecated}`);
  if (facts.lastPublish && !finished) {
    const days = Math.floor(
      (now.getTime() - facts.lastPublish.getTime()) / 86_400_000,
    );
    if (days > staleAfterDays)
      reasons.push(
        `aucune version publiée depuis le ${facts.lastPublish.toISOString().slice(0, 10)}`,
      );
  }
  if (repo === 'archived')
    reasons.push(`dépôt ${facts.githubRepo} archivé sur GitHub`);
  if (repo === 'missing')
    reasons.push(`dépôt ${facts.githubRepo} introuvable sur GitHub`);
  return reasons;
}

export function renderReport(findings: Finding[]): string {
  if (findings.length === 0) return '';
  const rows = findings.map(
    ({ name, version, reasons }) =>
      `| \`${name}\` | ${version} | ${reasons.join('<br>')} |`,
  );
  return [
    `Paquets du catalog qui semblent abandonnés (dépréciés, archivés, ou sans version depuis plus de ${staleAfterDays} jours).`,
    'Un paquet fini, qui ne publiera plus et ce n’est pas grave, va dans `tools/finished-packages.ts` avec sa raison.',
    '',
    '| Paquet | Version | Signal |',
    '| --- | --- | --- |',
    ...rows,
    '',
    'Généré chaque semaine par `.github/workflows/unmaintained-deps.yml`.',
    '',
  ].join('\n');
}

async function fetchJson(url: string, headers: HeadersInit): Promise<unknown> {
  const response = await fetch(url, { headers });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}

async function repoState(repo: string): Promise<RepoState> {
  const token = process.env.GITHUB_TOKEN;
  const response = await fetch(`https://api.github.com/repos/${repo}`, {
    headers: {
      accept: 'application/vnd.github+json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
  if (response.status === 404) return 'missing';
  if (!response.ok)
    throw new Error(`GitHub answered ${response.status} for ${repo}`);
  const body: unknown = await response.json();
  return isRecord(body) && body.archived === true ? 'archived' : 'active';
}

async function main(): Promise<void> {
  const manifest: unknown = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  );
  const catalog =
    isRecord(manifest) &&
    isRecord(manifest.workspaces) &&
    isRecord(manifest.workspaces.catalog)
      ? manifest.workspaces.catalog
      : {};
  const now = new Date();
  const findings: Finding[] = [];
  for (const [name, version] of Object.entries(catalog)) {
    if (typeof version !== 'string') continue;
    const body = await fetchJson(
      `https://registry.npmjs.org/${name.replace('/', '%2F')}`,
      { accept: 'application/json' },
    );
    const facts = readPackument(version, body);
    const repo = facts.githubRepo
      ? await repoState(facts.githubRepo)
      : undefined;
    const reasons = assess(
      facts,
      repo,
      now,
      Object.hasOwn(finishedPackages, name),
    );
    if (reasons.length > 0) findings.push({ name, version, reasons });
  }
  process.stdout.write(renderReport(findings));
}

if (import.meta.main) await main();

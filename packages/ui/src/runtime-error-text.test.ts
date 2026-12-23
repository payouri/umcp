import { expect, test } from 'bun:test';
import type { Problem, RuntimeError } from '@umcp/contracts';
import { bindFrench } from '../test/french.ts';
import { problemText as problemTextIn } from './problem-text.ts';
import {
  describeCause as describeCauseIn,
  describeRuntimeError as describeRuntimeErrorIn,
} from './runtime-error-text.ts';
import { discoveryCause } from './server-detail-model.ts';

const describeRuntimeError = bindFrench(describeRuntimeErrorIn);
const describeCause = bindFrench(describeCauseIn);
const problemText = bindFrench(problemTextIn);

const base: RuntimeError = {
  seq: 1,
  at: '2026-01-01T00:00:00.000Z',
  level: 'error',
  message: '{"module":"fs"}',
};

test.each([
  ['auth_rejected', undefined, "Module fs : l'API a refusé la clé (401)"],
  ['unreachable', undefined, "Module fs : l'API est injoignable"],
  [
    'upstream_error',
    undefined,
    "Module fs : l'API a répondu par une erreur serveur (5xx)",
  ],
  [
    'contract_mismatch',
    'fs_search',
    "Module fs : la réponse de l'API ne suit plus le contrat (tool fs_search)",
  ],
] as const)('%s names the Module', (reason, tool, text) => {
  expect(
    describeRuntimeError({
      ...base,
      alert: { module: 'fs', reason, ...(tool && { tool }) },
    }),
  ).toBe(text);
});

test('an error without a known code shows what the server sent', () => {
  expect(describeRuntimeError({ ...base, message: 'disk on fire' })).toBe(
    'disk on fire',
  );
});

test.each([
  [
    'npm install of pkg@1.0.0 failed (1)',
    'L’installation npm de pkg@1.0.0 a échoué (code 1).',
  ],
  [
    'uv tool install of pkg==1.0 failed (no exit code)',
    'L’installation uv de pkg==1.0 a échoué (sans code de sortie).',
  ],
  [
    'npm install of pkg@1.0.0 failed (no exit code)',
    'L’installation npm de pkg@1.0.0 a échoué (sans code de sortie).',
  ],
  [
    'uv tool install of pkg==1.0 failed (2)',
    'L’installation uv de pkg==1.0 a échoué (code 2).',
  ],
  [
    'extraction of uv 0.5.0 failed (no exit code)',
    'L’extraction de uv 0.5.0 a échoué (sans code de sortie).',
  ],
  [
    'npm install of pkg@1.0.0 left no package.json',
    'L’installation npm de pkg@1.0.0 est incomplète : il manque package.json.',
  ],
  [
    'download of node 22.1.0 failed: SHA-256 mismatch',
    'Le téléchargement de node 22.1.0 a échoué : SHA-256 mismatch',
  ],
  [
    'extraction of uv 0.5.0 failed (2)',
    'L’extraction de uv 0.5.0 a échoué (code 2).',
  ],
  [
    'no node 22.1.0 build for linux-riscv64',
    'node 22.1.0 n’existe pas pour la plateforme linux-riscv64.',
  ],
  [
    'cannot resolve the latest version of pkg',
    'La dernière version de pkg est introuvable.',
  ],
  [
    'cannot resolve the digest of mcp/x:latest: 404',
    'Le digest docker de mcp/x:latest est introuvable : 404',
  ],
  ['no executable named x in a, b', 'Aucun exécutable nommé x dans a, b.'],
  [
    'pkg has several executables and none is named pkg: name the one to run after -p',
    'pkg a plusieurs exécutables et aucun ne s’appelle pkg : nommez celui à lancer après -p.',
  ],
  ['pkg declares no executable', 'pkg ne déclare aucun exécutable.'],
  [
    'docker needs the Docker socket, which is not mounted: mount /var/run/docker.sock of the host at /run/d.sock',
    'Docker a besoin de son socket, qui n’est pas monté : montez /var/run/docker.sock de l’hôte sur /run/d.sock.',
  ],
  [
    '5 crashes in a row, the last one because it failed to start: npm install of p@1 failed (1)',
    '5 crashs de suite, le dernier au démarrage. L’installation npm de p@1 a échoué (code 1).',
  ],
  [
    '5 crashes in a row, the last one because it stopped answering pings',
    '5 crashs de suite, le dernier parce que le serveur ne répondait plus aux pings.',
  ],
  [
    '5 crashes in a row, the last one because it was ended by SIGKILL',
    '5 crashs de suite, le dernier sur le signal SIGKILL.',
  ],
  [
    '5 crashes in a row, the last one because it exited with code 1',
    '5 crashs de suite, le dernier avec le code de sortie 1.',
  ],
])('%s reads in French', (cause, text) => {
  expect(describeCause(cause)).toBe(text);
});

test('a cause nobody listed is quoted as is', () => {
  expect(describeCause('ENOSPC: no space left on device')).toBe(
    'ENOSPC: no space left on device',
  );
});

test('the header of a server and the banner say a cause with the same text', () => {
  const problem: Problem = {
    code: 'discovery_failed',
    severity: 'error',
    carrier: { kind: 'entry', name: 'a' },
    message: 'Discovery failed, no tool exposed: npm install of p@1 failed (1)',
  };
  const header = describeCause(discoveryCause(problem) ?? '');
  expect(problemText(problem)).toEndWith(header);
});

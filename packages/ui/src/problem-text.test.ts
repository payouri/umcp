import { expect, test } from 'bun:test';
import type { Problem } from '@umcp/contracts';
import { bindFrench } from '../test/french.ts';
import { problemText as problemTextIn } from './problem-text.ts';

const problemText = bindFrench(problemTextIn);

const problem = (code: Problem['code'], message: string): Problem => ({
  code,
  severity: 'warning',
  carrier: { kind: 'entry', name: 'mongo' },
  message,
});

test('a Problem with a fixed meaning reads in French, not as the Gateway wrote it', () => {
  const english = 'MDB_API_KEY looks like a secret written in plain text';
  const text = problemText(problem('secret_plaintext', english));
  expect(text).not.toBe(english);
  expect(text).toContain('secret écrit en clair');
});

test('a Problem that quotes the Config reads in French and keeps the key', () => {
  const text = problemText(
    problem('unknown_key', 'unknown key settings.foo, ignored'),
  );
  expect(text).toBe('clé inconnue settings.foo, ignorée');
});

test('a Problem that quotes a reason leads in French and keeps the reason', () => {
  const text = problemText(problem('entry_invalid', 'url: Required'));
  expect(text).toBe('entrée invalide : url: Required');
});

test('config_missing names the missing Secrets and variables', () => {
  const text = problemText(
    problem(
      'config_missing',
      'the Secret or variable needs-secret/API_KEY is absent or empty: the server is not launched',
    ),
  );
  expect(text).toContain('needs-secret/API_KEY');
  expect(text).toContain('absent ou vide');
});

test('a failed Discovery and a Profile citing a missing entry read in French', () => {
  expect(
    problemText(
      problem('discovery_failed', 'Discovery failed, no tool exposed: boom'),
    ),
  ).toBe('découverte en échec, aucun tool exposé : boom');
  expect(
    problemText(
      problem(
        'profile_unknown_entry',
        'the Profile cites ghost, which is not an entry: it is served with the servers found',
      ),
    ),
  ).toContain('Profil cite ghost');
});

test('cut instructions of a Profile read in French, not as the Gateway wrote them', () => {
  expect(
    problemText(
      problem(
        'instructions_truncated',
        'the instructions of the Profile pass 4096 characters: they are cut',
      ),
    ),
  ).toBe(
    'les instructions du Profil dépassent 4096 caractères : elles sont coupées',
  );
});

test('secret_plaintext says Coffre, the domain term, and names the variable', () => {
  const text = problemText(
    problem(
      'secret_plaintext',
      'GITHUB_TOKEN looks like a secret written in plain text: move it to the Vault',
    ),
  );
  expect(text).toContain('GITHUB_TOKEN');
  expect(text).toContain('Coffre');
  expect(text).not.toContain('Vault');
});

test('docker_memory_replaced names the -m and the --memory-swap it ignores', () => {
  expect(
    problemText(
      problem(
        'docker_memory_replaced',
        '-m 256m and --memory-swap 512m are ignored: memoryMax 1G is passed to docker as -m instead',
      ),
    ),
  ).toBe(
    '-m 256m et --memory-swap 512m sont ignorés : memoryMax 1G est passé à docker en -m à la place',
  );
});

test('a start that failed twice reads in French, in failure or after a Discovery', () => {
  const twice =
    'exited on server/discover, then failed on initialize: boom (exit code 1)';
  const said =
    's’est arrêté sur server/discover, puis a échoué sur initialize : boom (exit code 1)';
  const text = (code: 'discovery_failed' | 'entry_failed', message: string) =>
    problemText({
      code,
      severity: 'error',
      carrier: { kind: 'entry', name: 'a' },
      message,
    });

  expect(
    text('discovery_failed', `Discovery failed, no tool exposed: ${twice}`),
  ).toBe(`découverte en échec, aucun tool exposé : ${said}`);
  expect(
    text(
      'entry_failed',
      `5 crashes in a row, the last one because it failed to start: ${twice}`,
    ),
  ).toBe(`le serveur est en échec : ${said}`);
});

test('the logged payloads say when they also go to the collector', () => {
  const off =
    'the arguments and results of every tool call are written to the log (--log-payloads), masked and cut to 4 KiB';
  const on = off.replace(
    '(--log-payloads)',
    '(--log-payloads) and sent to the collector',
  );
  expect(problemText(problem('payloads_logged', off))).not.toContain(
    'Collecteur',
  );
  expect(problemText(problem('payloads_logged', on))).toContain(
    'envoyés au Collecteur',
  );
});

test('the three Problems of the Gateway memory ceiling read in French', () => {
  const of = (code: Problem['code'], message: string) =>
    problemText({
      code,
      severity: 'warning',
      carrier: { kind: 'gateway' },
      message,
    });
  expect(
    of(
      'gateway_memory_max_too_low',
      'settings.gatewayMemoryMax 256M is under the 310M the Gateway uses: the ceiling stays at 1G',
    ),
  ).toBe(
    'gatewayMemoryMax 256M est sous les 310M que le Gateway utilise : le plafond reste à 1G',
  );
  expect(
    of(
      'gateway_memory_max_ignored',
      'settings.gatewayMemoryMax is ignored in process-group mode',
    ),
  ).toBe('gatewayMemoryMax est ignoré en mode groupe de processus');
  expect(
    of(
      'gateway_memory_limit_failed',
      'the memory.max of the gateway cgroup could not be written, so a leak is not capped: EACCES',
    ),
  ).toBe(
    'le memory.max du Gateway n’a pas pu être écrit, une fuite n’est donc pas plafonnée : EACCES',
  );
});

test.each([
  [
    'otel_secret_unusable',
    'the Secret otel/authorization of settings.otel.headers is absent or empty: nothing is sent to the collector',
    'le Secret otel/authorization, cité par un en-tête du Collecteur, est absent ou vide : rien n’est envoyé au Collecteur',
  ],
  [
    'otel_secret_unusable',
    'the Secret a, b of settings.otel.headers holds a line break or a character outside Latin-1: nothing is sent to the collector',
    'les Secrets a, b contiennent un saut de ligne ou un caractère hors Latin-1, qu’un en-tête n’accepte pas : rien n’est envoyé au Collecteur',
  ],
  [
    'secret_plaintext',
    'settings.otel.headers.Authorization looks like a secret written in plain text: move it to the Vault',
    'l’en-tête Authorization du Collecteur ressemble à un secret écrit en clair : créez un Secret, puis citez-le par ${secret:<nom>} dans la Config',
  ],
] as const)('the headers of the collector: %s', (code, message, expected) => {
  expect(
    problemText({
      code,
      severity: 'error',
      carrier: { kind: 'gateway' },
      message,
    }),
  ).toBe(expected);
});

test('an unreachable collector reads in French, with the address and the cause', () => {
  const text = (cause: string) =>
    problemText(
      problem(
        'collector_unreachable',
        `the collector at http://127.0.0.1:4318 is unreachable: ${cause}`,
      ),
    );
  const lead = 'Collecteur injoignable à http://127.0.0.1:4318 : ';
  expect(text('connection refused')).toBe(`${lead}connexion refusée`);
  expect(text('timeout')).toBe(`${lead}délai dépassé`);
  expect(text('HTTP 503')).toBe(`${lead}code HTTP 503`);
  expect(text('ENOTFOUND')).toBe(`${lead}ENOTFOUND`);
});

test.each([
  ['ColonExpected', 'syntaxe JSON incorrecte (ColonExpected)'],
  ['the root must be an object', 'la racine doit être un objet'],
  ['mcpServers must be an object', 'mcpServers doit être un objet'],
  [
    'a Profile cannot be named all: the name is reserved',
    'un Profil ne peut pas s’appeler all : ce nom est réservé',
  ],
  ['Error: EACCES: permission denied', 'Error: EACCES: permission denied'],
])('an unreadable Config says why in French: %s', (message, french) => {
  expect(problemText(problem('config_unreadable', message))).toBe(
    `fichier de Config illisible : ${french}`,
  );
});

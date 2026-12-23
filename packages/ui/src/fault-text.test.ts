import { describe, expect, test } from 'bun:test';
import {
  planEntry,
  type Problem,
  secretUseFaults,
  SettingsSchema,
} from '@umcp/contracts';
import { bindFrench } from '../test/french.ts';
import { faultsOfBody } from './editor-state.ts';
import { describeFault as describeFaultIn } from './fault-text.ts';
import './labels.ts';
import { problemText as problemTextIn } from './problem-text.ts';

const describeFault = bindFrench(describeFaultIn);
const problemText = bindFrench(problemTextIn);

const DURATION = 'Une durée comme 30s, 5m ou 1h.';
const NEVER =
  'Une durée comme 30s, 5m ou 1h, ou never pour ne jamais arrêter le serveur.';
const BOUNDS = 'Une durée entre 1ms et 596h.';
const SIZE = 'Une taille comme 512M ou 1G.';
const NAME = 'Lettres minuscules, chiffres et tirets, 32 caractères au plus.';
const COMMAND = 'La commande est obligatoire.';
const IN_COMMAND =
  'Un Secret ne peut pas aller dans la commande ni les arguments : passez-le par une variable d’environnement.';
const REFERENCE =
  'La référence doit occuper toute la valeur et nommer un Secret valide.';
const ENVIRONMENT =
  'Les références à l’environnement ne sont pas prises en charge : utilisez `${secret:…}`.';

const PATTERN = 'Invalid string: must match pattern /^\\d+(ms|s|m|h)$/';
const TOO_LONG = 'must be at least 1ms and at most 2147483647ms (about 596h)';

/** An entry wrong in one place, and the sentence of its field. */
const FORM: [string, string, Record<string, unknown>, string][] = [
  ['startupTimeout', 'format', { startupTimeout: '1h30m' }, DURATION],
  ['callTimeout', 'format', { callTimeout: 'vite' }, DURATION],
  ['idleTimeout', 'format', { idleTimeout: 'vite' }, NEVER],
  ['callTimeout', 'bounds', { callTimeout: '0s' }, BOUNDS],
  ['idleTimeout', 'bounds', { idleTimeout: '600h' }, BOUNDS],
  ['memoryMax', 'format', { memoryMax: '5Z' }, SIZE],
  ['command', 'empty', { command: '' }, COMMAND],
  ['command', 'absent', { command: undefined }, COMMAND],
  ['command', 'secret', { command: '${secret:A}' }, IN_COMMAND],
  ['args.0', 'secret', { args: ['${secret:A}'] }, IN_COMMAND],
  ['command', 'type', { command: 3 }, 'Un texte est attendu.'],
  ['args', 'type', { args: 'x' }, 'Une liste est attendue.'],
  [
    'disabled',
    'type',
    { disabled: 'oui' },
    'Oui ou non est attendu : true ou false.',
  ],
  ['type', 'unknown', { type: 'sse' }, 'Valeur invalide.'],
];

test.each(FORM)('the form says the %s %s fault', (field, _, wrong, text) => {
  const { faults } = planEntry('demo', { command: 'node', ...wrong }, []);
  const said = faults
    .filter((fault) => fault.path === field)
    .map((fault) => describeFault(fault.path, fault.message));
  expect(said).toEqual([text]);
});

test('the form says the name rule', () => {
  const { faults } = planEntry('Bad Name', { command: 'node' }, []);
  expect(faults.map((f) => describeFault(f.path, f.message))).toEqual([NAME]);
});

test.each([
  ['${secret:A}/x', REFERENCE],
  ['${HOME}', ENVIRONMENT],
])('the form says what is wrong with the env value %s', (value, text) => {
  const [reason = ''] = secretUseFaults({ command: 'node', env: { K: value } });
  expect(describeFault('env.K', reason.replace('env.K: ', ''))).toBe(text);
});

/** What the Gateway writes, in English, and the sentence of its field. */
const GATEWAY: [string, string, string][] = [
  ['startupTimeout', PATTERN, DURATION],
  ['callTimeout', PATTERN, DURATION],
  ['idleTimeout', PATTERN, NEVER],
  ['idleTimeout', 'Invalid input', NEVER],
  ['callTimeout', TOO_LONG, BOUNDS],
  ['memoryMax', 'must be a number with an optional K, M, G or T suffix', SIZE],
  [
    'name',
    'Invalid string: must match pattern /^[a-z0-9][a-z0-9-]{0,31}$/',
    NAME,
  ],
  ['command', 'Too small: expected string to have >=1 characters', COMMAND],
  ['command', 'Invalid input: expected string, received undefined', COMMAND],
  [
    'command',
    'a secret reference is not allowed in command or args',
    IN_COMMAND,
  ],
  [
    'args.1',
    'a secret reference is not allowed in command or args',
    IN_COMMAND,
  ],
  [
    'env.K',
    'a secret reference must be the whole value and name a valid Secret',
    REFERENCE,
  ],
  [
    'env.K',
    'environment reference not supported, use ${secret:…}',
    ENVIRONMENT,
  ],
  [
    'args.0',
    'Invalid input: expected string, received number',
    'Un texte est attendu.',
  ],
  ['env.K', 'Invalid input', 'Valeur invalide.'],
  [
    'args',
    "docker run -d breaks the stdio relay: the MCP server talks over the container's stdin and stdout, remove -d",
    'L’option docker run -d coupe le relais stdio : le serveur MCP parle sur l’entrée et la sortie du conteneur. Retirez -d.',
  ],
  [
    'args',
    'pkg@^1: only an exact version or latest is supported ("^1" is a range or a tag). Write pkg@<x.y.z>',
    'pkg@^1 : seule une version exacte ou latest est prise en charge, et « ^1 » est un intervalle ou un tag. Écrivez pkg@<x.y.z>.',
  ],
  [
    'args',
    'pkg>=1: only an exact version or latest is supported. Write pkg==<x.y.z>',
    'pkg>=1 : seule une version exacte ou latest est prise en charge. Écrivez pkg==<x.y.z>.',
  ],
  ['args', 'a refusal nobody listed', 'a refusal nobody listed'],
];

describe('a fault of the Gateway', () => {
  test.each(GATEWAY)('of a 422 on %s: %s', (path, message, text) => {
    const [fault] = faultsOfBody({
      error: 'x',
      errors: [{ path: `entry.${path}`, message }],
    });
    expect(describeFault(fault?.path ?? '', fault?.message ?? '')).toBe(text);
  });

  test.each(GATEWAY)('of the banner on %s: %s', (path, message, text) => {
    const written = message.includes('breaks the stdio') || path === 'args';
    const reason = written ? message : `${path}: ${message}`;
    expect(problemText(problem('entry_invalid', `${reason}; ${reason}`))).toBe(
      written
        ? `entrée invalide : ${text} ${text}`
        : `entrée invalide : ${path} : ${text} ${path} : ${text}`,
    );
  });
});

function problem(code: Problem['code'], message: string): Problem {
  return { code, severity: 'warning', carrier: { kind: 'config' }, message };
}

test.each<[Problem['code'], string, string]>([
  [
    'entry_invalid',
    'the name must match ^[a-z0-9][a-z0-9-]{0,31}$',
    `entrée invalide : name : ${NAME}`,
  ],
  [
    'setting_discarded',
    `settings.idleTimeout: Invalid input; the default applies`,
    `réglage écarté : settings.idleTimeout : ${NEVER} La valeur par défaut s’applique.`,
  ],
  [
    'setting_discarded',
    'settings.logLevel: Invalid option: expected one of "error"|"warn"; the default applies',
    'réglage écarté : settings.logLevel : Valeur invalide. La valeur par défaut s’applique.',
  ],
  [
    'setting_discarded',
    'settings must be an object: the defaults apply',
    'réglage écarté : settings doit être un objet : les valeurs par défaut s’appliquent.',
  ],
  [
    'profile_discarded',
    'the Profile name must match ^[a-z0-9]$; the Profile is dropped',
    `Profil écarté : ${NAME}`,
  ],
  [
    'profile_discarded',
    'a Profile must be a list of entry names, or an object with servers, hide and instructions; the Profile is dropped',
    'Profil écarté : Un Profil est une liste de noms d’entrées, ou un objet avec servers, hide et instructions.',
  ],
  [
    'profile_discarded',
    'profiles must be an object: no Profile applies',
    'Profil écarté : profiles doit être un objet : aucun Profil ne s’applique.',
  ],
  [
    'default_versions_discarded',
    'defaultVersions.npm.@scope/pkg must be an exact version; the line is dropped',
    'ligne de defaultVersions écartée : defaultVersions.npm.@scope/pkg : Une version exacte, sans intervalle ni tag.',
  ],
  [
    'default_versions_discarded',
    'defaultVersions.npm must be an object; the registry is dropped',
    'ligne de defaultVersions écartée : defaultVersions.npm doit être un objet : tout le registre est écarté.',
  ],
  [
    'default_versions_discarded',
    'defaultVersions must be an object: no line applies',
    'ligne de defaultVersions écartée : defaultVersions doit être un objet : aucune ligne ne s’applique.',
  ],
  [
    'default_profile_discarded',
    'defaultProfile: name: Invalid string: must match pattern /^x$/; enabled: Invalid input: expected boolean, received undefined; treated as absent',
    `defaultProfile écarté : name : ${NAME} enabled : Oui ou non est attendu : true ou false.`,
  ],
])('the banner reads %s in French: %s', (code, message, text) => {
  expect(problemText(problem(code, message))).toBe(text);
});

test.each<['gatewayMemoryMax' | 'otel', unknown, string]>([
  [
    'gatewayMemoryMax',
    '128M',
    'Il faut un nombre suivi de M ou G, 256M au moins.',
  ],
  ['gatewayMemoryMax', 512, 'Un texte est attendu.'],
  ['otel', 'http://127.0.0.1:4318', 'Valeur invalide.'],
  ['otel', { endpoint: 'ftp://x' }, 'endpoint : Une URL en http ou https.'],
  [
    'otel',
    { endpoint: 'http://x', headers: { A: 'clé €', B: 'x ${secret:k}' } },
    `headers.A : Un en-tête n’accepte ni saut de ligne ni caractère hors Latin-1. headers.B : ${REFERENCE}`,
  ],
  [
    'otel',
    { endpoint: 'http://x', headers: { 'X Y': 'v', B: 3 } },
    'headers.X Y : Valeur invalide. headers.B : Un texte est attendu.',
  ],
])('the banner reads a discarded %s %j in French', (key, value, text) => {
  const issues = SettingsSchema.shape[key].safeParse(value).error?.issues ?? [];
  const reasons = issues
    .map(({ path, message }) =>
      path.length > 0 ? `${path.join('.')}: ${message}` : message,
    )
    .join('; ');
  expect(
    problemText(
      problem(
        'setting_discarded',
        `settings.${key}: ${reasons}; the default applies`,
      ),
    ),
  ).toBe(
    `réglage écarté : settings.${key} : ${text} La valeur par défaut s’applique.`,
  );
});

test('a reason the form words by hand is kept', () => {
  expect(describeFault('env.K', 'variable en double')).toBe(
    'variable en double',
  );
});

test('a variable whose name holds a colon is still read in French', () => {
  expect(problemText(problem('entry_invalid', 'env.A:B: Invalid input'))).toBe(
    'entrée invalide : env.A:B : Valeur invalide.',
  );
});

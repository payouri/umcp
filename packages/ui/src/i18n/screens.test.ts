import { expect, test } from 'bun:test';
import {
  type Fault,
  type PasteResult,
  parsePaste,
  planEntry,
  type Problem,
  secretUseFaults,
  SettingsSchema,
  splitEntry,
} from '@umcp/contracts';
import { bindFrench } from '../../test/french.ts';
import { crashRowReason } from '../crash-text.ts';
import { editJson, initialState, plan } from '../editor-state.ts';
import { describeFault, describeIssues, describePaste } from '../fault-text.ts';
import { ago } from '../format.ts';
import { problemText } from '../problem-text.ts';
import { announcement } from '../problems-model.ts';
import { describeCause } from '../runtime-error-text.ts';
import {
  detailSections,
  headerCause,
  reasonText,
} from '../server-detail-model.ts';
import { en } from './en/index.ts';
import '../labels.ts';

const frenchPaste = bindFrench(describePaste);

/** A word of French a sentence in English would not hold. */
const FRENCH =
  /[àâçéèêîôûù«»]|\b(le|la|les|une?|des|est|de|du|pas|pour|serveur|entrée|valeur|nom)\b/i;

const said = (faults: readonly Fault[]) =>
  faults.map((fault) => describeFault(en, fault.path, fault.message));

const row = (variable: string, more: Record<string, unknown> = {}) => ({
  variable,
  value: '',
  secret: false,
  fill: false,
  ...more,
});

test('each fault `contracts` writes for the editor reads in English', () => {
  const { faults } = planEntry(
    'Bad Name',
    { command: '', memoryMax: '5Z', callTimeout: 'x', args: 'x' },
    [
      row(''),
      row('A', { value: '1' }),
      row('A', { value: '2' }),
      row('B B', { secret: true }),
      row('C', { secret: true }),
      row('D', { fill: true }),
      row('E', { reference: 'demo/E' }),
    ],
  );
  const texts = said(faults);
  expect(texts).toContain('a variable name is empty');
  expect(texts).toContain('duplicate variable');
  expect(texts).toContain('type the value in plain text');
  expect(texts).toContain('The command is required.');
  for (const text of texts) expect(text).not.toMatch(FRENCH);
});

test('each refusal of the JSON view reads in English', () => {
  const start = initialState({
    name: 'demo',
    draft: { command: 'x' },
    rows: [],
    stored: false,
  });
  const texts = ['[]', '{"env":{}}'].flatMap((text) =>
    said(plan(editJson(start, text)).faults),
  );
  expect(texts).toEqual([
    'The JSON must be an object.',
    '`env` is not written in the JSON: use the table of variables.',
  ]);
});

const refusal = (result: PasteResult) => (result.ok ? '' : result.error);

const PASTES = [
  '{',
  '[]',
  '{}',
  '{"mcpServers":{"a":1}}',
  '{"mcpServers":{"a":{"url":"http://x"}}}',
  '{"mcpServers":{"a":{"command":"x","env":1}}}',
];

test.each(PASTES)('the refusal of %s reads in English', (pasted) => {
  const written = refusal(parsePaste(pasted));
  // The French is the one `contracts` writes, unchanged.
  expect(frenchPaste(written)).toBe(written);
  // The parser's own words follow "Unreadable JSON", whatever they are.
  expect(describePaste(en, written).split('JSON:')[0]).not.toMatch(FRENCH);
  expect(describePaste(en, written)).not.toBe(written);
});

test('the warnings of a paste and a broken `env` read in English', () => {
  const result = parsePaste(
    '{"mcpServers":{"My Server":{"command":"x","args":["${HOME}"]}}}',
  );
  const warnings = result.ok ? (result.entries[0]?.warnings ?? []) : [];
  expect(warnings).toHaveLength(2);
  const split = splitEntry({ command: 'x', env: 1 }, { pasted: false });
  for (const written of [...warnings, 'error' in split ? split.error : '']) {
    expect(frenchPaste(written)).toBe(written);
    expect(describePaste(en, written)).not.toMatch(FRENCH);
  }
});

test('a secret used where it cannot be reads in English', () => {
  const reasons = secretUseFaults({ command: '${secret:A}' });
  expect(describeIssues(en, reasons.join('; '))).toEqual([
    'command: A Secret cannot go in the command or the arguments: pass it through an environment variable.',
  ]);
});

const NOW = Date.parse('2026-01-01T12:00:00Z');
const before = (ms: number) => new Date(NOW - ms).toISOString();

test.each([
  [1000, 'just now'],
  [12_000, '12 s ago'],
  [180_000, '3 min ago'],
  [2 * 3_600_000, '2 h ago'],
  [4 * 86_400_000, '4 d ago'],
])('%d ms ago reads in English', (elapsed, text) => {
  expect(ago(en, before(elapsed), NOW)).toBe(text);
});

test('a row, a cause, a Problem and the live region read in English', () => {
  const failed: Problem = {
    code: 'entry_failed',
    severity: 'error',
    carrier: { kind: 'entry', name: 'mongo' },
    message: 'npm install of p@1 failed (1)',
    line: 2,
    column: 3,
  };
  expect(
    crashRowReason(en, { state: 'failed', last_error_seq: 0, calls: [] }, NOW),
  ).toBe('5 crashes in a row');
  expect(describeCause(en, failed.message)).toBe(
    'npm install of p@1 failed (code 1).',
  );
  expect(problemText(en, failed)).toBe(
    'the server has failed (line 2, column 3): npm install of p@1 failed (code 1).',
  );
  expect(announcement(en, [failed], () => 'failed')).toBe(
    'New problem: mongo, failed',
  );
  expect([1, 2].map(en.problems.errors)).toEqual(['1 error', '2 errors']);
  expect(
    detailSections(en, {
      server: { state: 'sleeping', last_error_seq: 0, calls: [] },
      discoveryFailed: false,
      errors: { count: 0, loading: false, failed: false },
    }).empty,
  ).toBe('No crash · no runtime error · no running call · not discovered yet');
});

const TWICE =
  'exited on server/discover, then failed on initialize: boom (exit code 1)';
const PAYLOADS =
  'the arguments and results of every tool call are written to the log (--log-payloads)';

test.each<[Problem['code'], string, string]>([
  [
    'config_unreadable',
    'ColonExpected',
    'unreadable Config file: invalid JSON syntax (ColonExpected)',
  ],
  [
    'discovery_failed',
    `Discovery failed, no tool exposed: ${TWICE}`,
    `discovery failed, no tool exposed: ${TWICE}`,
  ],
  [
    'entry_failed',
    `5 crashes in a row, the last one because it failed to start: ${TWICE}`,
    `the server has failed: ${TWICE}`,
  ],
  [
    'gateway_memory_max_too_low',
    'settings.gatewayMemoryMax 256M is under the 310M the Gateway uses: the ceiling stays at 1G',
    'gatewayMemoryMax 256M is under the 310M the Gateway uses: the ceiling stays at 1G',
  ],
  [
    'gateway_memory_max_too_low',
    'settings.gatewayMemoryMax 256M is under the 310M the Gateway uses: no ceiling is written',
    'gatewayMemoryMax 256M is under the 310M the Gateway uses: no ceiling is written',
  ],
  [
    'gateway_memory_max_ignored',
    'settings.gatewayMemoryMax is ignored in process-group mode',
    'gatewayMemoryMax is ignored in process group mode',
  ],
  [
    'gateway_memory_limit_failed',
    'the memory.max of the gateway cgroup could not be written, so the ceiling stays at 1G: EACCES',
    'the memory.max of the Gateway could not be written, the ceiling stays at 1G: EACCES',
  ],
  [
    'gateway_memory_limit_failed',
    'the memory.max of the gateway cgroup could not be written, so a leak is not capped: EACCES',
    'the memory.max of the Gateway could not be written, so a leak is not capped: EACCES',
  ],
  [
    'payloads_logged',
    `${PAYLOADS}, masked and cut to 4 KiB`,
    `${PAYLOADS}, masked and cut at 4 KiB`,
  ],
  [
    'payloads_logged',
    `${PAYLOADS} and sent to the collector, masked and cut to 4 KiB`,
    `${PAYLOADS} and sent to the Collector, masked and cut at 4 KiB`,
  ],
  [
    'otel_secret_unusable',
    'the Secret a of settings.otel.headers is absent or empty: nothing is sent to the collector',
    'the Secret a, cited by a header of the Collector, is absent or empty: nothing is sent to the Collector',
  ],
  [
    'otel_secret_unusable',
    'the Secret a, b of settings.otel.headers is absent or empty: nothing is sent to the collector',
    'the Secrets a, b, cited by headers of the Collector, are absent or empty: nothing is sent to the Collector',
  ],
  [
    'otel_secret_unusable',
    'the Secret a of settings.otel.headers holds a line break or a character outside Latin-1: nothing is sent to the collector',
    'the Secret a holds a line break or a character outside Latin-1, which a header does not accept: nothing is sent to the Collector',
  ],
  [
    'otel_secret_unusable',
    'the Secret a, b of settings.otel.headers holds a line break or a character outside Latin-1: nothing is sent to the collector',
    'the Secrets a, b hold a line break or a character outside Latin-1, which a header does not accept: nothing is sent to the Collector',
  ],
  [
    'secret_plaintext',
    'settings.otel.headers.Authorization looks like a secret written in plain text: move it to the Vault',
    'the Authorization header of the Collector looks like a secret written in plain text: create a Secret, then cite it as ${secret:<name>} in the Config',
  ],
  ...(
    [
      ['connection refused', 'connection refused'],
      ['timeout', 'timed out'],
      ['HTTP 503', 'HTTP code 503'],
      ['ENOTFOUND', 'ENOTFOUND'],
    ] as const
  ).map(([cause, text]): [Problem['code'], string, string] => [
    'collector_unreachable',
    `the collector at http://127.0.0.1:4318 is unreachable: ${cause}`,
    `Collector unreachable at http://127.0.0.1:4318: ${text}`,
  ]),
])('the banner reads %s in English: %s', (code, message, text) => {
  expect(
    problemText(en, {
      code,
      severity: 'warning',
      carrier: { kind: 'gateway' },
      message,
    }),
  ).toBe(text);
});

test.each<['gatewayMemoryMax' | 'otel', unknown, string]>([
  [
    'gatewayMemoryMax',
    '128M',
    'A number followed by M or G is expected, 256M at least.',
  ],
  ['otel', { endpoint: 'ftp://x' }, 'endpoint: An http or https URL.'],
  [
    'otel',
    { endpoint: 'http://x', headers: { A: 'clé €' } },
    'headers.A: A header takes no line break and no character outside Latin-1.',
  ],
])('a discarded %s %j reads in English', (key, value, text) => {
  const reasons = (
    SettingsSchema.shape[key].safeParse(value).error?.issues ?? []
  )
    .map(({ path, message }) =>
      path.length > 0 ? `${path.join('.')}: ${message}` : message,
    )
    .join('; ');
  expect(
    problemText(en, {
      code: 'setting_discarded',
      severity: 'warning',
      carrier: { kind: 'config' },
      message: `settings.${key}: ${reasons}; the default applies`,
    }),
  ).toBe(`setting discarded: settings.${key}: ${text} The default applies.`);
});

test('a start that failed twice says so in the header, in English', () => {
  const cause = (outcome: 'silence' | 'exit') =>
    headerCause(
      en,
      {
        state: 'crashed',
        last_error_seq: 0,
        calls: [],
        last_crash: {
          at: before(0),
          cause: 'start',
          code: 1,
          signal: null,
          stderr_tail: [],
          after_probe: { outcome, cause: 'boom (exit code 1)' },
        },
      },
      undefined,
    );
  expect(reasonText(cause('exit') ?? [])).toBe(TWICE);
  expect(cause('silence')).toEqual([
    'did not answer ',
    { mono: 'server/discover' },
    ', then failed on ',
    { mono: 'initialize' },
    ': boom (exit code 1)',
  ]);
});

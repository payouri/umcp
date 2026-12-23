import { describe, expect, test } from 'bun:test';
import { EMPTY_PARSED, parseConfig } from './config/parse.ts';
import { collectProblems, type ProblemInput } from './problems.ts';

function input(over: Partial<ProblemInput> & { text?: string } = {}) {
  const result = parseConfig(
    over.text ??
      JSON.stringify({
        mcpServers: {
          a: { command: 'x', memoryMax: '1G' },
          b: { command: 'x' },
          Bad: { command: 'x' },
        },
      }),
  );
  if (!result.ok) throw new Error('bad fixture');
  return {
    status: { state: 'ok', loadedAt: new Date(0) },
    config: result.config,
    runtime: new Map(),
    toolIssues: [],
    profileProblems: [],
    memoryMaxApplied: false,
    shortSecrets: [],
    payloadsLogged: false,
    logsExported: false,
    otelSecrets: { missing: [], unusable: [] },
    ...over,
  } satisfies ProblemInput;
}

const codes = (value: ProblemInput) =>
  collectProblems(value).map(
    (p) => `${p.code}:${p.carrier.name ?? p.carrier.kind}`,
  );

describe('collectProblems', () => {
  test('carries what the file holds, and memoryMax ignored without a cgroup', () => {
    expect(codes(input())).toEqual([
      'entry_invalid:Bad',
      'memory_max_ignored:a',
    ]);
  });

  test('npx launched with a form the Gateway does not read raises "launched with wrapper"', () => {
    const text = JSON.stringify({
      mcpServers: {
        odd: { command: 'npx', args: ['-y', '--no-install', 'pkg'] },
        read: { command: 'npx', args: ['-y', 'pkg@1.0.0'] },
        other: { command: 'docker', args: ['run', 'x'] },
      },
    });
    expect(codes(input({ text }))).toEqual(['launched_with_wrapper:odd']);
  });

  test('uvx launched with a form the Gateway does not read raises "launched with wrapper" too', () => {
    const text = JSON.stringify({
      mcpServers: {
        odd: { command: 'uvx', args: ['--python', '3.12', 'pkg'] },
        read: { command: 'uvx', args: ['--from', 'pkg@1.0.0', 'bin'] },
      },
    });
    expect(codes(input({ text }))).toEqual(['launched_with_wrapper:odd']);
  });

  test('a written docker --name is always replaced and raises a warning', () => {
    const text = JSON.stringify({
      mcpServers: {
        renamed: { command: 'docker', args: ['run', '--name', 'mine', 'img'] },
        same: {
          command: 'docker',
          args: ['run', '--name=umcp-same', 'img'],
        },
        plain: { command: 'docker', args: ['run', 'img'] },
      },
    });
    expect(codes(input({ text }))).toEqual([
      'docker_name_replaced:renamed',
      'docker_name_replaced:same',
    ]);
  });

  test('a docker run with -t is an invalid entry', () => {
    const text = JSON.stringify({
      mcpServers: { tty: { command: 'docker', args: ['run', '-t', 'img'] } },
    });
    expect(codes(input({ text }))).toEqual(['entry_invalid:tty']);
  });

  test('a docker entry is no concern of memory_max_ignored: dockerd applies -m in both modes', () => {
    const text = JSON.stringify({
      mcpServers: {
        d: { command: 'docker', args: ['run', 'img'], memoryMax: '256M' },
        odd: {
          command: 'docker',
          args: ['run', '--weird', 'img'],
          memoryMax: '256M',
        },
      },
    });
    expect(codes(input({ text }))).toEqual(['memory_max_ignored:odd']);
  });

  test('a written -m next to memoryMax raises a warning, a -m alone does not', () => {
    const text = JSON.stringify({
      mcpServers: {
        both: {
          command: 'docker',
          args: ['run', '-m', '128m', 'img'],
          memoryMax: '256M',
        },
        alone: { command: 'docker', args: ['run', '-m', '128m', 'img'] },
      },
    });
    const problems = collectProblems(input({ text }));
    expect(problems.map((p) => `${p.code}:${p.carrier.name}`)).toEqual([
      'docker_memory_replaced:both',
    ]);
    expect(problems[0]?.message).toBe(
      '-m 128m is ignored: memoryMax 256M is passed to docker as -m instead',
    );
  });

  test('a written --memory-swap next to memoryMax is ignored with the -m, and the warning names it', () => {
    const text = JSON.stringify({
      mcpServers: {
        both: {
          command: 'docker',
          args: ['run', '--memory-swap', '512m', '-m', '256m', 'img'],
          memoryMax: '1G',
        },
        swap: {
          command: 'docker',
          args: ['run', '--memory-swap=2g', 'img'],
          memoryMax: '1G',
        },
      },
    });
    expect(collectProblems(input({ text })).map((p) => p.message)).toEqual([
      '-m 256m and --memory-swap 512m are ignored: memoryMax 1G is passed to docker as -m instead',
      '--memory-swap 2g is ignored: memoryMax 1G is passed to docker as -m instead',
    ]);
  });

  test('memoryMax is not ignored once it can be applied', () => {
    expect(codes(input({ memoryMaxApplied: true }))).toEqual([
      'entry_invalid:Bad',
    ]);
  });

  test('a Secret too short to mask reliably is a warning carried by the Secret', () => {
    const problems = collectProblems(input({ shortSecrets: ['db/pin'] }));
    expect(problems.find((p) => p.code === 'secret_too_short')).toMatchObject({
      severity: 'warning',
      carrier: { kind: 'secret', name: 'db/pin' },
    });
  });

  test('--log-payloads raises a warning carried by the Gateway, for as long as it is on', () => {
    const on = collectProblems(input({ payloadsLogged: true }));
    expect(on.find((p) => p.code === 'payloads_logged')).toMatchObject({
      severity: 'warning',
      carrier: { kind: 'gateway' },
    });
    expect(codes(input())).not.toContain('payloads_logged:gateway');
  });

  test('a memory.max that could not be written is a warning of the Gateway', () => {
    expect(
      collectProblems(input({ memoryCeiling: { error: 'EACCES' } })).find(
        (p) => p.code === 'gateway_memory_limit_failed',
      ),
    ).toMatchObject({
      severity: 'warning',
      carrier: { kind: 'gateway' },
      message:
        'the memory.max of the gateway cgroup could not be written, so a leak is not capped: EACCES',
    });
    expect(codes(input())).not.toContain('gateway_memory_limit_failed:gateway');
  });

  test('a ceiling under the memory used says what was asked, used and kept', () => {
    const memoryCeiling = {
      inForce: '1G',
      tooLow: { asked: '256M', used: '310M' },
    };
    expect(
      collectProblems(input({ memoryCeiling })).find(
        (p) => p.code === 'gateway_memory_max_too_low',
      ),
    ).toMatchObject({
      severity: 'warning',
      carrier: { kind: 'gateway' },
      message:
        'settings.gatewayMemoryMax 256M is under the 310M the Gateway uses: the ceiling stays at 1G',
    });
  });

  test('gatewayMemoryMax set in process-group mode is a warning, its absence is not', () => {
    const text = JSON.stringify({ settings: { gatewayMemoryMax: '1G' } });
    const code = 'gateway_memory_max_ignored:gateway';
    expect(codes(input({ text }))).toContain(code);
    expect(codes(input({ text, memoryMaxApplied: true }))).not.toContain(code);
    expect(codes(input())).not.toContain(code);
  });

  test('an unreadable file is an error of the Config, with its position', () => {
    const problems = collectProblems(
      input({
        status: {
          state: 'error',
          loadedAt: new Date(0),
          error: { message: 'oops', line: 4, column: 2 },
        },
        config: EMPTY_PARSED,
      }),
    );
    expect(problems).toEqual([
      {
        code: 'config_unreadable',
        severity: 'error',
        carrier: { kind: 'config' },
        message: 'oops',
        line: 4,
        column: 2,
      },
    ]);
  });

  test('a failed server and an empty discovery are errors of the entry', () => {
    const problems = collectProblems(
      input({
        runtime: new Map([
          ['a', { state: 'failed', reason: 'spawn ENOENT' }],
          ['b', { state: 'running', tools: 0 }],
        ]),
      }),
    );
    expect(
      problems
        .filter((p) => p.severity === 'error')
        .map((p) => [p.code, p.carrier.name]),
    ).toEqual([
      ['entry_invalid', 'Bad'],
      ['entry_failed', 'a'],
      ['discovery_failed', 'b'],
    ]);
  });

  test('a failed Discovery on a server that is not in failure is a Discovery Problem', () => {
    const problems = collectProblems(
      input({
        runtime: new Map([
          ['a', { state: 'crashed', discoveryError: 'spawn ENOENT' }],
        ]),
      }),
    );
    expect(
      problems.filter((p) => p.carrier.name === 'a' && p.severity === 'error'),
    ).toEqual([
      {
        code: 'discovery_failed',
        severity: 'error',
        carrier: { kind: 'entry', name: 'a' },
        message: 'Discovery failed, no tool exposed: spawn ENOENT',
      },
    ]);
  });

  test('collisions and long names are warnings of the entry', () => {
    const problems = collectProblems(
      input({
        toolIssues: [
          { kind: 'collision', server: 'b', name: 'a_x' },
          {
            kind: 'too_long',
            server: 'a',
            name: 'a_y',
            length: 120,
            limit: 117,
          },
        ],
      }),
    );
    expect(
      problems
        .filter((p) => p.code.startsWith('name_'))
        .map((p) => [p.code, p.severity, p.carrier.name]),
    ).toEqual([
      ['name_collision', 'warning', 'b'],
      ['name_too_long', 'warning', 'a'],
    ]);
  });

  test('is deduced from the state: a cause that goes takes its Problem along', () => {
    const state = input({
      runtime: new Map([['a', { state: 'failed', reason: 'x' }]]),
    });
    expect(codes(state)).toContain('entry_failed:a');
    state.runtime = new Map([['a', { state: 'running', tools: 3 }]]);
    expect(codes(state)).not.toContain('entry_failed:a');
  });

  test('config_missing names the Secrets, and no Discovery failure comes with it', () => {
    const problems = collectProblems(
      input({
        runtime: new Map([
          ['a', { state: 'config_missing', missing: ['a/KEY', 'a/OTHER'] }],
        ]),
      }),
    );
    const problem = problems.find((p) => p.code === 'config_missing');
    expect(problem).toMatchObject({
      severity: 'error',
      carrier: { kind: 'entry', name: 'a' },
    });
    expect(problem?.message).toContain('a/KEY, a/OTHER');
    expect(problems.map((p) => p.code)).not.toContain('discovery_failed');
  });

  test('a clear value under a secret-looking name is a warning that never shows the value', () => {
    const problems = collectProblems(
      input({
        text: JSON.stringify({
          mcpServers: {
            a: { command: 'x', env: { API_KEY: 'hunter2-value', LANG: 'fr' } },
            b: { command: 'x', env: { API_KEY: `\${secret:b/API_KEY}` } },
          },
        }),
      }),
    ).filter((p) => p.code === 'secret_plaintext');
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({
      severity: 'warning',
      carrier: { kind: 'entry', name: 'a' },
    });
    expect(problems[0]?.message).toContain('API_KEY');
    expect(JSON.stringify(problems)).not.toContain('hunter2');
  });

  test('a Secret that the command line expands is a warning that never shows the value', () => {
    const problems = collectProblems(
      input({
        text: JSON.stringify({
          mcpServers: {
            a: {
              command: 'sh',
              args: ['-c', `run \${TOKEN}`],
              env: { TOKEN: `\${secret:a/TOKEN}` },
            },
            b: {
              command: 'sh',
              args: ['-c', `run \${TOKEN}`],
              env: { TOKEN: 'plain' },
            },
            c: { command: 'x', env: { TOKEN: `\${secret:c/TOKEN}` } },
          },
        }),
      }),
    ).filter((p) => p.code === 'secret_in_command_line');
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({
      severity: 'warning',
      carrier: { kind: 'entry', name: 'a' },
    });
    expect(problems[0]?.message).toContain('TOKEN');
  });
});

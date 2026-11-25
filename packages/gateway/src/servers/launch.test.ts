import { describe, expect, test } from 'bun:test';
import {
  baseEnv,
  emptyModuleVariables,
  expandVariables,
  resolveCommand,
  secretVariablesInCommandLine,
} from './launch.ts';

describe('baseEnv', () => {
  test('keeps the SDK allow list, LANG and XDG_RUNTIME_DIR, and nothing else', () => {
    expect(
      baseEnv({
        HOME: '/h',
        USER: 'u',
        LOGNAME: 'u',
        SHELL: '/bin/zsh',
        PATH: '/bin',
        TERM: 'xterm',
        LANG: 'C',
        XDG_RUNTIME_DIR: '/run',
        DISPLAY: ':0',
        UMCP_TOKEN: 't',
        XDG_CONFIG_HOME: '/c',
      }),
    ).toEqual({
      HOME: '/h',
      USER: 'u',
      LOGNAME: 'u',
      SHELL: '/bin/zsh',
      PATH: '/bin',
      TERM: 'xterm',
      LANG: 'C',
      XDG_RUNTIME_DIR: '/run',
    });
  });

  test('skips what the Gateway lacks and an exported shell function', () => {
    expect(baseEnv({ HOME: '/h', SHELL: '() { :; }' })).toEqual({ HOME: '/h' });
  });
});

describe('expandVariables', () => {
  const env = { A: 'a', EMPTY: '' };

  test.each([
    [`\${A}`, 'a'],
    [`x-\${A}-y`, 'x-a-y'],
    [`\${A:-d}`, 'a'],
    [`\${B:-d}`, 'd'],
    [`\${B:-}`, ''],
    [`\${EMPTY:-d}`, ''],
    [`\${B}`, `\${B}`],
    ['$A', '$A'],
    [`\${secret:a}`, `\${secret:a}`],
    [`\${A}\${A}`, 'aa'],
  ])('%s becomes %s', (text, expected) => {
    expect(expandVariables(text, env)).toBe(expected);
  });

  test('a name of the prototype chain is absent', () => {
    expect(expandVariables(`\${toString}`, env)).toBe(`\${toString}`);
  });
});

describe('resolveCommand', () => {
  const self = { command: '/bin/umcp', args: [] };

  test('umcp becomes the running binary, only when it is the whole command', () => {
    expect(
      resolveCommand({ command: 'umcp', args: ['modules', 'fs'] }, {}, self),
    ).toEqual({ command: '/bin/umcp', args: ['modules', 'fs'] });
    expect(resolveCommand({ command: 'umcp2', args: [] }, {}, self)).toEqual({
      command: 'umcp2',
      args: [],
    });
  });

  test('umcp stays as written without a launcher', () => {
    expect(
      resolveCommand({ command: 'umcp', args: [] }, {}, undefined),
    ).toEqual({ command: 'umcp', args: [] });
  });

  test('command is expanded before it is compared', () => {
    expect(
      resolveCommand({ command: `\${BIN}`, args: [] }, { BIN: 'umcp' }, self),
    ).toEqual({ command: '/bin/umcp', args: [] });
  });
});

describe('secretVariablesInCommandLine', () => {
  test('names the variables that command or args expand and that hold a Secret', () => {
    expect(
      secretVariablesInCommandLine({
        command: 'sh',
        args: ['-c', `run \${TOKEN} \${PLAIN} \${GONE} \${OBJ} \${TOKEN}`],
        env: {
          TOKEN: `\${secret:t}`,
          PLAIN: 'p',
          OBJ: { k: `\${secret:o}` },
        },
      }),
    ).toEqual(['TOKEN', 'OBJ']);
  });

  test('a Secret variable that nothing expands is fine', () => {
    expect(
      secretVariablesInCommandLine({
        command: 'x',
        args: ['$TOKEN'],
        env: { TOKEN: `\${secret:t}` },
      }),
    ).toEqual([]);
  });
});

describe('emptyModuleVariables', () => {
  const fs = { command: 'umcp', args: ['modules', 'fs'] };

  test('lists a required variable the entry declares empty', () => {
    expect(
      emptyModuleVariables({
        ...fs,
        env: { FS_BASE_URL: '', FS_API_KEY: 'k' },
      }),
    ).toEqual(['FS_BASE_URL']);
  });

  test('ignores an absent variable, an unknown Module and another command', () => {
    expect(emptyModuleVariables({ ...fs, env: {} })).toEqual([]);
    expect(
      emptyModuleVariables({
        command: 'umcp',
        args: ['modules', 'nope'],
        env: { FS_BASE_URL: '' },
      }),
    ).toEqual([]);
    expect(
      emptyModuleVariables({
        command: 'node',
        args: [],
        env: { FS_BASE_URL: '' },
      }),
    ).toEqual([]);
  });
});

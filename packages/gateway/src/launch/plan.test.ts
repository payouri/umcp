import { describe, expect, test } from 'bun:test';
import {
  dockerOverrides,
  dockerRunArgs,
  parseImage,
  pinnedImage,
  planLaunch,
} from './plan.ts';

describe('planLaunch', () => {
  test('reads npx -y with a package at latest', () => {
    expect(planLaunch('npx', ['-y', 'mongodb-mcp-server'])).toEqual({
      kind: 'npm',
      packages: [{ name: 'mongodb-mcp-server', version: 'latest' }],
      bin: undefined,
      args: [],
    });
  });

  test('reads a pinned scoped package and the arguments after it', () => {
    expect(planLaunch('npx', ['@scope/pkg@1.2.3', '--flag', 'value'])).toEqual({
      kind: 'npm',
      packages: [{ name: '@scope/pkg', version: '1.2.3' }],
      bin: undefined,
      args: ['--flag', 'value'],
    });
  });

  test('reads several -p, then the executable', () => {
    expect(
      planLaunch('npx', [
        '-y',
        '-p',
        '@heroku/mcp-server@1.2.13',
        '-p',
        'heroku@11.12.1',
        'heroku-mcp-server',
        '--x',
      ]),
    ).toEqual({
      kind: 'npm',
      packages: [
        { name: '@heroku/mcp-server', version: '1.2.13' },
        { name: 'heroku', version: '11.12.1' },
      ],
      bin: 'heroku-mcp-server',
      args: ['--x'],
    });
  });

  test('reads --package and --package=', () => {
    const plan = planLaunch('npx', [
      '--yes',
      '--package',
      'a@1.0.0',
      '--package=b@latest',
      'run',
    ]);
    expect(plan).toMatchObject({
      kind: 'npm',
      packages: [
        { name: 'a', version: '1.0.0' },
        { name: 'b', version: 'latest' },
      ],
      bin: 'run',
    });
  });

  test('treats pkg@latest like pkg', () => {
    expect(planLaunch('npx', ['pkg@latest'])).toMatchObject({
      packages: [{ name: 'pkg', version: 'latest' }],
    });
  });

  test.each(['@^3', '@next', '@3', '@~1.2.3', '@'])(
    'refuses the version %s as an input error',
    (suffix) => {
      const plan = planLaunch('npx', ['-y', `pkg${suffix}`]);
      expect(plan.kind).toBe('invalid');
    },
  );

  test('refuses a bad version in a -p too', () => {
    expect(planLaunch('npx', ['-p', 'pkg@next', 'bin']).kind).toBe('invalid');
  });

  test('refuses a short version npm would read as a range', () => {
    expect(planLaunch('npx', ['-y', 'foo@1.2']).kind).toBe('invalid');
  });

  test.each([
    [['-c', 'echo hi']],
    [['-y', '--no-install', 'pkg']],
    [['-y']],
    [[]],
    [['-p']],
    [['./local-dir']],
    [['github:user/repo']],
    [['--', 'pkg']],
  ])('launches %j as written, with the wrapper', (args) => {
    expect(planLaunch('npx', args)).toEqual({ kind: 'wrapper' });
  });

  test('leaves the other launchers alone', () => {
    for (const command of ['docker', 'bunx', '/usr/bin/npx', 'umcp', 'uv']) {
      expect(planLaunch(command, ['-y', 'pkg'])).toEqual({ kind: 'plain' });
    }
  });

  test('picks the managed node for "node"', () => {
    expect(planLaunch('node', ['build/index.js'])).toEqual({ kind: 'node' });
  });
});

describe('planLaunch, uvx', () => {
  test('reads a package named after uvx, at latest or pinned', () => {
    expect(planLaunch('uvx', ['mcp-server-git'])).toEqual({
      kind: 'pypi',
      packages: [{ name: 'mcp-server-git', version: 'latest' }],
      bin: 'mcp-server-git',
      args: [],
    });
    expect(planLaunch('uvx', ['pkg@1.2.3', '--flag'])).toMatchObject({
      packages: [{ name: 'pkg', version: '1.2.3' }],
      args: ['--flag'],
    });
    expect(planLaunch('uvx', ['pkg==1.2.3'])).toMatchObject({
      packages: [{ name: 'pkg', version: '1.2.3' }],
    });
    expect(planLaunch('uvx', ['pkg@latest'])).toMatchObject({
      packages: [{ name: 'pkg', version: 'latest' }],
    });
  });

  test('reads --from and --with, both spellings, and runs the executable that follows', () => {
    expect(
      planLaunch('uvx', [
        '--from',
        'My_Pkg==1.0.0',
        '--with=other@2.0.0',
        '--with',
        'third',
        'my-bin',
        'serve',
      ]),
    ).toEqual({
      kind: 'pypi',
      packages: [
        { name: 'my-pkg', version: '1.0.0' },
        { name: 'other', version: '2.0.0' },
        { name: 'third', version: 'latest' },
      ],
      bin: 'my-bin',
      args: ['serve'],
    });
    expect(planLaunch('uvx', ['--from=pkg@1.0.0', 'bin'])).toMatchObject({
      packages: [{ name: 'pkg', version: '1.0.0' }],
      bin: 'bin',
    });
  });

  test('keeps the executable as written when the package is named after uvx with --with', () => {
    expect(planLaunch('uvx', ['--with', 'x', 'Foo_Bar@1.0.0'])).toMatchObject({
      packages: [
        { name: 'foo-bar', version: '1.0.0' },
        { name: 'x', version: 'latest' },
      ],
      bin: 'Foo_Bar',
    });
  });

  test('reads uv tool run like uvx', () => {
    expect(
      planLaunch('uv', ['tool', 'run', '--from', 'pkg==1.0.0', 'bin', 'a']),
    ).toEqual(planLaunch('uvx', ['--from', 'pkg==1.0.0', 'bin', 'a']));
  });

  test.each([['pkg>=1'], ['pkg@next'], ['pkg@^1'], ['pkg[extra]==1.0.0']])(
    'refuses %s as an input error',
    (spec) => {
      expect(planLaunch('uvx', [spec]).kind).toBe('invalid');
      expect(planLaunch('uvx', ['--from', spec, 'bin']).kind).toBe('invalid');
    },
  );

  test.each([
    [['--python', '3.12', 'pkg']],
    [['--from']],
    [['--from', 'a', '--from', 'b', 'bin']],
    [['--with', 'x']],
    [[]],
    [['./local']],
    [['git+https://example.test/repo.git']],
    [['--', 'pkg']],
  ])('launches %j as written, with the wrapper', (args) => {
    expect(planLaunch('uvx', args)).toEqual({ kind: 'wrapper' });
  });

  test('leaves other uv subcommands alone', () => {
    expect(planLaunch('uv', ['run', 'x'])).toEqual({ kind: 'plain' });
    expect(planLaunch('uv', ['tool', 'install', 'x'])).toEqual({
      kind: 'plain',
    });
  });
});

describe('planLaunch, docker run', () => {
  const box = (entry: string) => ({
    name: `umcp-${entry}-1`,
    label: 'umcp.gateway=g',
  });

  const grafana = [
    'run',
    '-i',
    '--rm',
    '-m',
    '256m',
    '-e',
    'GRAFANA_URL',
    '-e',
    'GRAFANA_API_KEY',
    'mcp/grafana@sha256:9362bcf6aa0e44e61f645b905cec03fb346a946a34a4dafecd7f3e28d3724014',
    '-t',
    'stdio',
  ];

  test('reads the grafana entry: what follows the image goes to the container', () => {
    const plan = planLaunch('docker', grafana);
    expect(plan).toEqual({
      kind: 'docker',
      options: ['-e', 'GRAFANA_URL', '-e', 'GRAFANA_API_KEY'],
      image:
        'mcp/grafana@sha256:9362bcf6aa0e44e61f645b905cec03fb346a946a34a4dafecd7f3e28d3724014',
      args: ['-t', 'stdio'],
      writtenName: undefined,
      writtenMemory: { tokens: ['-m', '256m'], value: '256m' },
      writtenSwap: undefined,
    });
  });

  test('completes -i, --rm and --name', () => {
    const plan = planLaunch('docker', ['run', '-m', '1g', 'img', 'x']);
    if (plan.kind !== 'docker') throw new Error(plan.kind);
    expect(dockerRunArgs(plan, box('grafana'))).toEqual([
      'run',
      '-i',
      '--rm',
      '--name',
      'umcp-grafana-1',
      '--label',
      'umcp.gateway=g',
      '-m',
      '1g',
      'img',
      'x',
    ]);
  });

  test('memoryMax goes in -m, as written, and wins over every spelling of -m', () => {
    for (const written of [
      ['-m', '1g'],
      ['--memory', '1g'],
      ['--memory=1g'],
      ['-m1g'],
    ]) {
      const plan = planLaunch('docker', ['run', ...written, 'img']);
      if (plan.kind !== 'docker') throw new Error(plan.kind);
      expect(dockerRunArgs(plan, box('a'), '512M')).toEqual([
        'run',
        '-i',
        '--rm',
        '--name',
        'umcp-a-1',
        '--label',
        'umcp.gateway=g',
        '-m',
        '512M',
        'img',
      ]);
    }
  });

  test('memoryMax is added when the entry wrote no -m, and a written -m stays without it', () => {
    const none = planLaunch('docker', ['run', 'img']);
    if (none.kind !== 'docker') throw new Error(none.kind);
    expect(dockerRunArgs(none, box('a'), '1G')).toContain('1G');
    expect(dockerRunArgs(none, box('a'))).not.toContain('-m');
    const written = planLaunch('docker', ['run', '--memory=1g', 'img']);
    if (written.kind !== 'docker') throw new Error(written.kind);
    expect(dockerRunArgs(written, box('a'))).toContain('--memory=1g');
  });

  test('memoryMax drops a written --memory-swap, which docker refuses below -m', () => {
    const plan = planLaunch('docker', [
      'run',
      '--memory-swap',
      '512m',
      '-m',
      '256m',
      'img',
    ]);
    if (plan.kind !== 'docker') throw new Error(plan.kind);
    expect(dockerRunArgs(plan, box('x'), '1G')).toEqual([
      'run',
      '-i',
      '--rm',
      '--name',
      'umcp-x-1',
      '--label',
      'umcp.gateway=g',
      '-m',
      '1G',
      'img',
    ]);
    expect(dockerRunArgs(plan, box('x'))).toEqual([
      'run',
      '-i',
      '--rm',
      '--name',
      'umcp-x-1',
      '--label',
      'umcp.gateway=g',
      '-m',
      '256m',
      '--memory-swap',
      '512m',
      'img',
    ]);
  });

  test('runs the image it is given in place of the written one', () => {
    const digest = `sha256:${'a'.repeat(64)}`;
    const plan = planLaunch('docker', [
      'run',
      '-e',
      'A=1',
      'mcp/grafana:1.2',
      '-t',
      'stdio',
    ]);
    if (plan.kind !== 'docker') throw new Error(plan.kind);
    expect(
      dockerRunArgs(plan, box('g'), undefined, pinnedImage(plan.image, digest)),
    ).toEqual([
      'run',
      '-i',
      '--rm',
      '--name',
      'umcp-g-1',
      '--label',
      'umcp.gateway=g',
      '-e',
      'A=1',
      `mcp/grafana@${digest}`,
      '-t',
      'stdio',
    ]);
  });

  test('does not duplicate what is written', () => {
    const plan = planLaunch('docker', ['run', '--interactive', '--rm', 'img']);
    if (plan.kind !== 'docker') throw new Error(plan.kind);
    expect(dockerRunArgs(plan, box('a'))).toEqual([
      'run',
      '-i',
      '--rm',
      '--name',
      'umcp-a-1',
      '--label',
      'umcp.gateway=g',
      'img',
    ]);
  });

  test.each([['-d'], ['--detach'], ['-t'], ['--tty'], ['-it'], ['-di']])(
    'refuses %s before the image',
    (option) => {
      const plan = planLaunch('docker', ['run', option, 'img']);
      expect(plan.kind).toBe('invalid');
    },
  );

  test('lets -d after the image go to the container', () => {
    expect(planLaunch('docker', ['run', 'img', '-d', '-t'])).toMatchObject({
      kind: 'docker',
      args: ['-d', '-t'],
    });
  });

  test.each([[['--name', 'mine', 'img']], [['--name=mine', 'img']]])(
    'keeps the written name to replace it: %j',
    (rest) => {
      const plan = planLaunch('docker', ['run', ...rest]);
      if (plan.kind !== 'docker') throw new Error(plan.kind);
      expect(plan.writtenName).toBe('mine');
      expect(dockerRunArgs(plan, box('e'))).toContain('umcp-e-1');
      expect(dockerRunArgs(plan, box('e'))).not.toContain('mine');
    },
  );

  test('reads attached values and flags written together', () => {
    const plan = planLaunch('docker', [
      'run',
      '-m256m',
      '-iP',
      '--init',
      'img',
    ]);
    expect(plan).toMatchObject({
      kind: 'docker',
      options: ['-P', '--init'],
      writtenMemory: { tokens: ['-m256m'], value: '256m' },
      image: 'img',
    });
  });

  test.each([
    [['run', '--unknown', 'value', 'img']],
    [['run', '-m']],
    [['run']],
    [['run', '-i', '--']],
    [['ps']],
    [[]],
  ])('launches %j as written', (args) => {
    expect(planLaunch('docker', args)).toEqual({ kind: 'plain' });
  });
});

describe('parseImage', () => {
  const digest = `sha256:${'a'.repeat(64)}`;
  test.each([
    ['mcp/grafana', 'mcp/grafana', 'latest', undefined],
    ['mcp/grafana:1.2', 'mcp/grafana', '1.2', undefined],
    ['localhost:5000/x', 'localhost:5000/x', 'latest', undefined],
    ['ghcr.io/a/b:v2', 'ghcr.io/a/b', 'v2', undefined],
    [`a/b@${digest}`, 'a/b', 'latest', digest],
    [`a/b:v1@${digest}`, 'a/b', 'v1', digest],
  ])('%s', (image, repository, tag, expected) => {
    expect(parseImage(image)).toEqual({
      repository,
      tag,
      digest: expected,
      key: `${repository}:${tag}`,
    });
  });
});

describe('dockerOverrides', () => {
  const written = planLaunch('docker', [
    'run',
    '--name',
    'mine',
    '-m',
    '2g',
    'img:1',
  ]);

  test('reports the name and the memory that dockerRunArgs replaces', () => {
    if (written.kind !== 'docker') throw new Error('not docker');
    expect(dockerOverrides(written, 'a', '512M').map((o) => o.code)).toEqual([
      'docker_name_replaced',
      'docker_memory_replaced',
    ]);
    expect(
      dockerRunArgs(
        written,
        { name: 'umcp-a-1', label: 'umcp.gateway=g' },
        '512M',
      ),
    ).toContain('512M');
  });

  test('reports no memory override without memoryMax', () => {
    if (written.kind !== 'docker') throw new Error('not docker');
    expect(dockerOverrides(written, 'a').map((o) => o.code)).toEqual([
      'docker_name_replaced',
    ]);
  });
});

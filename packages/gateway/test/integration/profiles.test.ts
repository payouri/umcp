import { afterEach, describe, expect, test } from 'bun:test';
import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import type { FakeProgram } from '@umcp/platform';
import { createEchoServer } from '../fixtures/echo-server.ts';
import {
  echoProgram,
  type Harness,
  SESSION_REVISION,
  startHarness,
  TOKEN,
  URL_MCP,
} from './helpers.ts';

let harness: Harness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const echo = { command: 'echo-server', args: [] };
const other = { command: 'other-server', args: [] };
const off = { command: 'echo-server', disabled: true };

const instructed =
  (text: string): FakeProgram =>
  ({ stdin, stdout, exit }) =>
    createEchoServer(() => exit(3), text).connect(
      new StdioServerTransport(stdin, stdout),
    );

const toolNames = async (path: string) => {
  const session = await harness?.connect(undefined, path);
  const { tools } = (await session?.listTools()) ?? { tools: [] };
  return [
    ...new Set(tools.map((tool) => tool.name.slice(0, tool.name.indexOf('_')))),
  ].sort((a, b) => a.localeCompare(b));
};

const exposed = async (path: string) => {
  const session = await harness?.connect(undefined, path);
  const { tools } = (await session?.listTools()) ?? { tools: [] };
  return tools.map((tool) => tool.name);
};

describe('tool masks', () => {
  const masked = {
    profiles: {
      safe: { servers: ['echo', 'other'], hide: ['echo_fail', 'other_pid'] },
      plain: ['echo'],
    },
  };
  const start = (config: Record<string, unknown> = masked) =>
    startHarness(
      { echo, other },
      { 'echo-server': echoProgram, 'other-server': echoProgram },
      { config },
    );

  test('a hidden tool is absent from the Profile tools/list, the others stay', async () => {
    harness = await start();
    const names = await exposed('/mcp/safe');
    expect(names).not.toContain('echo_fail');
    expect(names).not.toContain('other_pid');
    expect(names).toContain('echo_echo');
    expect(names).toContain('other_fail');
    expect(await exposed('/mcp/plain')).toContain('echo_fail');
  });

  test('a call to a hidden tool fails as a call to an unknown tool', async () => {
    harness = await start();
    const session = await harness.connect(undefined, '/mcp/safe');
    const outcome = (name: string) =>
      session
        .callTool({ name, arguments: {} })
        .then(() => 'answered')
        .catch((error: unknown) => String(error));
    const hidden = await outcome('echo_fail');
    const unknown = await outcome('echo_ghost');
    expect(unknown).toContain('Unknown tool');
    expect(hidden.replace('echo_fail', '')).toBe(
      unknown.replace('echo_ghost', ''),
    );
  });

  test('/mcp/all ignores the mask', async () => {
    harness = await start();
    expect(await exposed('/mcp/all')).toContain('echo_fail');
  });

  test('/mcp applies the mask of the default Profile when it is active', async () => {
    harness = await start({
      ...masked,
      defaultProfile: { name: 'safe', enabled: true },
    });
    expect(await exposed('/mcp')).not.toContain('echo_fail');
    await harness.close();
    harness = await start({
      ...masked,
      defaultProfile: { name: 'safe', enabled: false },
    });
    expect(await exposed('/mcp')).toContain('echo_fail');
  });

  test('a mask no Snapshot knows raises a Problem on the Profile and keeps it served', async () => {
    harness = await start({
      profiles: {
        safe: { servers: ['echo'], hide: ['echo_fail', 'echo_ghost'] },
      },
    });
    const problem = harness.gateway
      .problems()
      .find(({ code }) => code === 'profile_unknown_tool');
    expect(problem?.carrier).toEqual({ kind: 'profile', name: 'safe' });
    expect(problem?.message).toContain('echo_ghost');
    expect(problem?.message).not.toContain('echo_fail');
    expect(await exposed('/mcp/safe')).not.toContain('echo_fail');
    expect(await exposed('/mcp/safe')).toContain('echo_echo');
  });
});

describe('tool Selections', () => {
  const selecting = {
    profiles: {
      lecture: {
        servers: ['echo', 'other'],
        only: { echo: ['echo_echo'] },
      },
      both: {
        servers: ['echo'],
        hide: ['echo_echo'],
        only: { echo: ['echo_echo', 'echo_ghost'] },
      },
    },
  };
  const start = (config: Record<string, unknown> = selecting) =>
    startHarness(
      { echo, other },
      { 'echo-server': echoProgram, 'other-server': echoProgram },
      { config },
    );

  test('a server in Selection exposes only the tools kept, the other servers all of theirs', async () => {
    harness = await start();
    const names = await exposed('/mcp/lecture');
    expect(names.filter((name) => name.startsWith('echo_'))).toEqual([
      'echo_echo',
    ]);
    expect(names).toContain('other_fail');
    expect(names).toContain('other_echo');
  });

  test('a call to a tool left out of the Selection fails as a call to an unknown tool', async () => {
    harness = await start();
    const session = await harness.connect(undefined, '/mcp/lecture');
    const outcome = (name: string) =>
      session
        .callTool({ name, arguments: {} })
        .then(() => 'answered')
        .catch((error: unknown) => String(error));
    const left = await outcome('echo_fail');
    const unknown = await outcome('echo_ghost');
    expect(unknown).toContain('Unknown tool');
    expect(left.replace('echo_fail', '')).toBe(
      unknown.replace('echo_ghost', ''),
    );
  });

  test('/mcp/all ignores the Selection', async () => {
    harness = await start();
    expect(await exposed('/mcp/all')).toContain('echo_fail');
  });

  test('a Profile that hides and selects on one server raises a Problem, and the Selection applies', async () => {
    harness = await start();
    const problems = harness.gateway
      .problems()
      .filter(({ carrier }) => carrier.name === 'both');
    expect(problems.map(({ code }) => code).sort()).toEqual([
      'profile_hide_and_only',
      'profile_unknown_selected_tool',
    ]);
    expect(
      problems.find(({ code }) => code === 'profile_unknown_selected_tool')
        ?.message,
    ).toContain('echo_ghost');
    expect(await exposed('/mcp/both')).toEqual(['echo_echo']);
  });
});

describe('Profiles', () => {
  test('/mcp/<profile> serves its servers only, /mcp/all serves everything', async () => {
    harness = await startHarness(
      { echo, other },
      { 'echo-server': echoProgram, 'other-server': echoProgram },
      { config: { profiles: { solo: ['other'] } } },
    );
    expect(await toolNames('/mcp/solo')).toEqual(['other']);
    expect(await toolNames('/mcp/all')).toEqual(['echo', 'other']);
    expect(await toolNames('/mcp')).toEqual(['echo', 'other']);
    expect(await toolNames('/mcp/')).toEqual(['echo', 'other']);
  });

  test('a call on a Profile cannot reach a server the Profile leaves out', async () => {
    harness = await startHarness(
      { echo, other },
      { 'echo-server': echoProgram, 'other-server': echoProgram },
      { config: { profiles: { solo: ['other'] } } },
    );
    const session = await harness.connect(undefined, '/mcp/solo');
    const outcome = await session
      .callTool({ name: 'echo_echo', arguments: { text: 'x' } })
      .catch((error: unknown) => error);
    expect(String(outcome)).toContain('Unknown tool');
  });

  test('/mcp serves the default Profile when it is defined and enabled', async () => {
    harness = await startHarness(
      { echo, other },
      { 'echo-server': echoProgram, 'other-server': echoProgram },
      {
        config: {
          profiles: { solo: ['other'] },
          defaultProfile: { name: 'solo', enabled: true },
        },
      },
    );
    expect(await toolNames('/mcp')).toEqual(['other']);
    expect(await toolNames('/mcp/')).toEqual(['other']);
    expect(await toolNames('/mcp/all')).toEqual(['echo', 'other']);
  });

  test('a disabled default Profile leaves /mcp on everything', async () => {
    harness = await startHarness(
      { echo, other },
      { 'echo-server': echoProgram, 'other-server': echoProgram },
      {
        config: {
          profiles: { solo: ['other'] },
          defaultProfile: { name: 'solo', enabled: false },
        },
      },
    );
    expect(await toolNames('/mcp')).toEqual(['echo', 'other']);
  });

  test('an unknown default Profile raises a Problem and /mcp serves everything', async () => {
    harness = await startHarness(
      { echo, other },
      { 'echo-server': echoProgram, 'other-server': echoProgram },
      {
        config: {
          profiles: { solo: ['other'] },
          defaultProfile: { name: 'ghost', enabled: true },
        },
      },
    );
    expect(await toolNames('/mcp')).toEqual(['echo', 'other']);
    expect(harness.gateway.problems().map((problem) => problem.code)).toContain(
      'default_profile_unknown',
    );
  });

  test('all is refused as a Profile name', async () => {
    harness = await startHarness({ echo }, undefined, {
      config: { profiles: { all: ['echo'] } },
    });
    expect(harness.gateway.problems()[0]).toMatchObject({
      code: 'config_unreadable',
    });
    expect(await toolNames('/mcp/all')).toEqual([]);
  });

  test('an unknown Profile is a 404 that names it and lists the existing ones', async () => {
    harness = await startHarness({ echo }, undefined, {
      config: { profiles: { solo: ['echo'], team: [] } },
    });
    const response = await harness.gateway.fetch(
      new Request(`${URL_MCP}/ghost`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${TOKEN}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: '{}',
      }),
    );
    expect(response.status).toBe(404);
    const body = (await response.json()) as {
      error: string;
      profiles: string[];
    };
    expect(body.error).toContain('ghost');
    expect(body.profiles).toEqual(['solo', 'team']);
  });

  test('the first request on an unknown Profile fails once, with no replay', async () => {
    harness = await startHarness({ echo }, undefined, {
      config: { profiles: { solo: ['echo'] } },
    });
    const requests: string[] = [];
    const client = new Client(
      { name: 'probe', version: '1.0.0' },
      SESSION_REVISION,
    );
    const gateway = harness.gateway;
    const outcome = await client
      .connect(
        new StreamableHTTPClientTransport(new URL(`${URL_MCP}/ghost`), {
          fetch: (input, init) => {
            const request = new Request(input, init);
            requests.push(`${request.method} ${new URL(request.url).pathname}`);
            return gateway.fetch(request);
          },
          requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
        }),
      )
      .then(
        () => 'connected',
        () => 'failed',
      );
    expect(outcome).toBe('failed');
    expect(requests).toEqual(['POST /mcp/ghost']);
    await client.close();
  });

  test('a Profile that cites a missing entry is served with the servers found', async () => {
    harness = await startHarness({ echo, off }, undefined, {
      config: { profiles: { broken: ['echo', 'ghost', 'off'] } },
    });
    expect(await toolNames('/mcp/broken')).toEqual(['echo']);
    const problems = harness.gateway
      .problems()
      .filter((problem) => problem.carrier.kind === 'profile');
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({
      code: 'profile_unknown_entry',
      carrier: { kind: 'profile', name: 'broken' },
    });
  });

  test('a disabled entry or an empty Profile raises no Problem and is served', async () => {
    harness = await startHarness({ echo, off }, undefined, {
      config: { profiles: { quiet: ['echo', 'off'], empty: [] } },
    });
    expect(await toolNames('/mcp/quiet')).toEqual(['echo']);
    expect(await toolNames('/mcp/empty')).toEqual([]);
    expect(
      harness.gateway
        .problems()
        .filter((problem) => problem.carrier.kind === 'profile'),
    ).toEqual([]);
  });

  test('the instructions of a Profile come from the Snapshots, in the order of the Config', async () => {
    harness = await startHarness(
      { echo, other },
      {
        'echo-server': instructed('Echo says hi.'),
        'other-server': instructed('Other says ho.'),
      },
      { config: { profiles: { both: ['other', 'echo'], solo: ['other'] } } },
    );
    const both = await harness.connect(undefined, '/mcp/both');
    expect(both.getInstructions()).toBe(
      '## echo (tools préfixés echo_)\nEcho says hi.\n\n## other (tools préfixés other_)\nOther says ho.',
    );
    const solo = await harness.connect(undefined, '/mcp/solo');
    expect(solo.getInstructions()).toBe(
      '## other (tools préfixés other_)\nOther says ho.',
    );
  });

  test('the instructions of a Profile replace the assembled text, and the other views keep it', async () => {
    harness = await startHarness(
      { echo, other },
      {
        'echo-server': instructed('Echo says hi.'),
        'other-server': instructed('Other says ho.'),
      },
      {
        config: {
          profiles: {
            own: { servers: ['echo'], instructions: 'Only this.' },
            plain: ['echo'],
          },
        },
      },
    );
    const own = await harness.connect(undefined, '/mcp/own');
    expect(own.getInstructions()).toBe('Only this.');
    const plain = await harness.connect(undefined, '/mcp/plain');
    expect(plain.getInstructions()).toBe(
      '## echo (tools préfixés echo_)\nEcho says hi.',
    );
  });

  test('hand-written instructions over 4096 characters are cut, with a Problem', async () => {
    harness = await startHarness(
      { echo },
      { 'echo-server': instructed('Echo says hi.') },
      {
        config: {
          profiles: {
            own: { servers: ['echo'], instructions: 'z'.repeat(5000) },
          },
        },
      },
    );
    const session = await harness.connect(undefined, '/mcp/own');
    const text = session.getInstructions() ?? '';
    expect(text.length).toBe(4096);
    expect(text).toContain('coupées');
    expect(
      harness.gateway
        .problems()
        .some(
          (problem) =>
            problem.code === 'instructions_truncated' &&
            problem.carrier.name === 'own',
        ),
    ).toBe(true);
  });

  test('instructions over 4096 characters are cut by whole blocks, with a Problem', async () => {
    harness = await startHarness(
      { echo, other },
      {
        'echo-server': instructed('x'.repeat(2500)),
        'other-server': instructed('y'.repeat(2500)),
      },
      { config: { profiles: { both: ['echo', 'other'] } } },
    );
    const session = await harness.connect(undefined, '/mcp/both');
    const text = session.getInstructions() ?? '';
    expect(text.length).toBeLessThanOrEqual(4096);
    expect(text).toContain('## echo ');
    expect(text).not.toContain('## other ');
    expect(text).toContain('coupées');
    expect(
      harness.gateway
        .problems()
        .some(
          (problem) =>
            problem.code === 'instructions_truncated' &&
            problem.carrier.name === 'both',
        ),
    ).toBe(true);
  });
});

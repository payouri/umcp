import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import {
  echoMcpServers,
  type RunningBinary,
  SESSION_REVISION,
  startBinary,
} from './harness.ts';
import { umcpBin } from './umcp-bin.ts';

// A stand-in `docker` first in the PATH, so that no daemon is needed. Like the
// real one, a container outlives the `docker run` that started it: its marker
// file goes only with `docker kill` or `docker rm -f`, never when the client
// dies. The Gateway must therefore be the one that removes it. A container
// keeps its label in its marker file, and `ps` applies a label filter.
let dir: string;
let containers: string;
let path: string;

beforeAll(async () => {
  if (!existsSync(umcpBin())) {
    throw new Error(`no binary at ${umcpBin()}: run "bun run build" first`);
  }
  dir = await mkdtemp(join(tmpdir(), 'umcp-e2e-fakedocker-'));
  containers = join(dir, 'containers');
  await mkdir(containers);
  const echo = echoMcpServers.echo;
  const script = `#!/bin/sh
cd "${containers}" || exit 1
case "$1" in
  run)
    while [ $# -gt 0 ]; do
      if [ "$1" = --name ]; then name="$2"; fi
      if [ "$1" = --label ]; then label="$2"; fi
      shift
    done
    printf '%s' "$label" > "$name"
    exec "${echo.command}" ${echo.args.map((arg) => `"${arg}"`).join(' ')}
    ;;
  kill)
    [ -e "$2" ] || { echo "Error: No such container: $2" >&2; exit 1; }
    rm -f "$2"
    ;;
  ps)
    want=
    for arg in "$@"; do
      case "$arg" in label=*) want="\${arg#label=}" ;; esac
    done
    for name in *; do
      [ -e "$name" ] || continue
      if [ -z "$want" ] || [ "$(cat "$name")" = "$want" ]; then
        echo "$name $name"
      fi
    done
    exit 0
    ;;
  rm)
    shift
    for name in "$@"; do [ "$name" = -f ] || rm -f "$name"; done
    ;;
esac
`;
  const bin = join(dir, 'bin');
  await mkdir(bin);
  await writeFile(join(bin, 'docker'), script);
  await chmod(join(bin, 'docker'), 0o755);
  path = `${bin}:${process.env.PATH}`;
});
afterAll(() => rm(dir, { recursive: true, force: true }));

const left = () => readdir(containers);

// Pinned by digest, so the Gateway does not ask a registry for the tag (8.8).
const image = `some/image@sha256:${'0'.repeat(64)}`;

async function callEcho(binary: RunningBinary) {
  const client = new Client(
    { name: 'e2e', version: '1.0.0' },
    SESSION_REVISION,
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${binary.origin}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${binary.token}` } },
    }),
  );
  try {
    return await client.callTool({
      name: 'box_echo',
      arguments: { text: 'hi' },
    });
  } finally {
    await client.close();
  }
}

/** A container of the Gateway: `umcp-<gateway id>-<entry>-<n>`. */
const ofBox = /^umcp-[0-9a-f]{8}-box-\d+$/;

test('a Gateway killed with SIGKILL leaves a container, and the next one on the same data removes it before it launches anything', async () => {
  const xdg = await mkdtemp(join(tmpdir(), 'umcp-e2e-restart-'));
  // Not this Gateway's: another Gateway's container, or the user's own.
  await writeFile(join(containers, 'umcp-grafana'), 'umcp.gateway=00000000');
  await writeFile(join(containers, 'umcp-db'), '');
  try {
    const first = await startBinary({
      path,
      dir: xdg,
      mcpServers: { box: { command: 'docker', args: ['run', image] } },
    });
    // The call starts the container and keeps it up (idle stop is 10 min).
    await callEcho(first);
    const mine = (await left()).filter((name) => ofBox.test(name));
    expect(mine).toHaveLength(1);

    process.kill(first.pid, 'SIGKILL');
    await first.stop();
    expect(await left()).toContain(mine[0] as string);

    const second = await startBinary({ path, dir: xdg, mcpServers: {} });
    try {
      expect((await left()).sort()).toEqual(['umcp-db', 'umcp-grafana']);
    } finally {
      await second.stop();
    }
  } finally {
    await rm(join(containers, 'umcp-grafana'), { force: true });
    await rm(join(containers, 'umcp-db'), { force: true });
    await rm(xdg, { recursive: true, force: true });
  }
}, 60_000);

test('a Gateway that stops kills the container of its docker entry', async () => {
  const binary = await startBinary({
    path,
    mcpServers: { box: { command: 'docker', args: ['run', image] } },
  });
  await callEcho(binary);
  const running = await left();
  expect(running).toHaveLength(1);
  expect(running[0]).toMatch(ofBox);
  await binary.stop();
  expect(await left()).toEqual([]);
}, 60_000);

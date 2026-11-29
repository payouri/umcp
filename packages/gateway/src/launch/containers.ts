import { createHash } from 'node:crypto';
import type { Platform, Timer } from '@umcp/platform';
import type { Logger } from '../log/logger.ts';

/** How long a `docker` call may take: a daemon that hangs must not hold an arrest or a start. */
export const DOCKER_CALL_MS = 2000;
/** The label that ties a container to the Gateway that launched it. */
export const GATEWAY_LABEL = 'umcp.gateway';

/**
 * The id of a Gateway installation: a hash of its data directory. Two
 * Gateways on one daemon (the installed one, `bun run dev`, a test) have
 * different data directories, so neither touches the containers of the
 * other. A Gateway restarted on the same data directory finds the
 * containers of the previous one.
 */
export const gatewayContainerId = (dataDir: string) =>
  createHash('sha256').update(dataDir).digest('hex').slice(0, 8);

/** Who a container belongs to: the name of the instance, and the label of the Gateway. */
export interface ContainerIdentity {
  name: string;
  /** `umcp.gateway=<id>`, what `docker run --label` gets. */
  label: string;
}

/** Hands out the identity of each container a Gateway launches. */
export interface ContainerNames {
  /** The id of the Gateway, from `gatewayContainerId`. */
  readonly gateway: string;
  /**
   * A name no other instance of this Gateway holds: a replacement started
   * while the instance it replaces drains does not collide with it.
   */
  next(entry: string): ContainerIdentity;
}

export function createContainerNames(gateway: string): ContainerNames {
  let launched = 0;
  return {
    gateway,
    next: (entry) => {
      launched += 1;
      return {
        name: `umcp-${gateway}-${entry}-${launched}`,
        label: `${GATEWAY_LABEL}=${gateway}`,
      };
    },
  };
}

/** Runs `docker <args>` on the platform's clock, giving up after `DOCKER_CALL_MS`. */
async function docker(
  platform: Platform,
  env: Readonly<Record<string, string>>,
  args: string[],
) {
  let timer: Timer | undefined;
  const late = new Promise<{ code: null; output: string }>((resolve) => {
    timer = platform.setTimer(
      () =>
        resolve({
          code: null,
          output: `no answer within ${DOCKER_CALL_MS} ms`,
        }),
      DOCKER_CALL_MS,
    );
  });
  try {
    return await Promise.race([
      platform.run({ command: 'docker', args, env }),
      late,
    ]);
  } finally {
    timer?.cancel();
  }
}

/**
 * What the running container `name` holds in memory, page cache included: its
 * init pid by `docker inspect`, then the cgroup of that pid. Bounded like every
 * other docker call, so a hung daemon leaves `/health` without a figure instead
 * of without an answer.
 */
export async function containerMemoryBytes(
  platform: Platform,
  env: Readonly<Record<string, string>>,
  name: string,
): Promise<number | undefined> {
  const result = await docker(platform, env, [
    'inspect',
    '--format',
    '{{.State.Pid}}',
    name,
  ]);
  const pid = Number.parseInt(result.output.trim(), 10);
  return result.code === 0 && pid > 0
    ? platform.cgroupMemoryOfPid(pid)
    : undefined;
}

/**
 * `docker kill` of the container of an instance (spec section 9.5). Part of
 * the stop sequence: a failure (daemon down, container already gone) is
 * logged and never blocks the stop.
 */
export async function killContainer(
  platform: Platform,
  env: Readonly<Record<string, string>>,
  log: Logger,
  name: string,
): Promise<void> {
  const result = await docker(platform, env, ['kill', name]);
  if (result.code !== 0) {
    log.warn('container.kill_failed', {
      container: name,
      code: result.code,
      message: result.output.trim(),
    });
  }
}

/**
 * Removes the containers that a previous Gateway on the same data directory
 * left (spec section 8.8), before anything is launched. Only the containers
 * that carry this Gateway's label are listed: another Gateway's, a user's
 * own, and the container the Gateway itself runs in carry none. Without
 * docker, or with the daemon down, there is nothing to remove.
 */
export async function removeOrphanContainers(
  platform: Platform,
  env: Readonly<Record<string, string>>,
  log: Logger,
  gateway: string,
): Promise<void> {
  const listed = await docker(platform, env, [
    'ps',
    '-a',
    '--filter',
    `label=${GATEWAY_LABEL}=${gateway}`,
    '--format',
    '{{.ID}} {{.Names}}',
  ]);
  if (listed.code !== 0) {
    log.debug('container.sweep_skipped', { message: listed.output.trim() });
    return;
  }
  const ids: string[] = [];
  const names: string[] = [];
  for (const line of listed.output.split('\n')) {
    const [id, name] = line.trim().split(' ');
    if (id === undefined || id === '' || name === undefined) continue;
    ids.push(id);
    names.push(name);
  }
  if (ids.length === 0) return;
  const removed = await docker(platform, env, ['rm', '-f', ...ids]);
  if (removed.code !== 0) {
    log.warn('container.sweep_failed', {
      containers: names,
      code: removed.code,
      message: removed.output.trim(),
    });
    return;
  }
  log.info('container.swept', { containers: names });
}

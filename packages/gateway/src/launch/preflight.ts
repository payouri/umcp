import { stat } from 'node:fs/promises';
import { basename } from 'node:path';

/** A launch that cannot work and will not by itself: no retry, the server fails at once. */
export class UnlaunchableError extends Error {}

/**
 * Checks what a command needs from the host before it is spawned, or returns
 * nothing when there is nothing to check. Rejects with an `UnlaunchableError`
 * when that is missing, any other error counting as a failed start.
 */
export type Preflight = (command: {
  command: string;
  args: readonly string[];
}) => Promise<void> | undefined;

/**
 * Docker in a container reaches dockerd through a socket the operator mounts
 * at `socket`: an entry that runs `docker` cannot start without it.
 */
export function dockerSocketPreflight(socket: string): Preflight {
  const check = async () => {
    const present = await stat(socket).then(
      () => true,
      () => false,
    );
    if (!present) {
      throw new UnlaunchableError(
        `docker needs the Docker socket, which is not mounted: mount /var/run/docker.sock of the host at ${socket}`,
      );
    }
  };
  return ({ command }) =>
    basename(command) === 'docker' ? check() : undefined;
}

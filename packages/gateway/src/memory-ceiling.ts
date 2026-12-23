import { DEFAULT_GATEWAY_MEMORY_MAX, memoryMaxBytes } from '@umcp/contracts';
import type { Platform } from '@umcp/platform';
import type { Logger } from './log/logger.ts';

/** What became of the ceiling of the `gateway` leaf, sizes as `memoryMax` writes them. */
export interface CeilingStatus {
  /** The ceiling written last. Absent when none could be. */
  inForce?: string;
  /** A wanted ceiling that was under what the Gateway uses, so not written. */
  tooLow?: { asked: string; used: string };
  /** Why the last write failed. Stays until one goes through. */
  error?: string;
}

export interface MemoryCeiling {
  /**
   * Brings the `memory.max` of the Gateway's leaf to `configured`, the default
   * when absent. Does nothing in process-group mode, nor when that ceiling is
   * already in force and the last write went through. Never rejects.
   */
  apply(configured: string | undefined): Promise<void>;
  status(): CeilingStatus;
}

const bytesOf = (size: string) => memoryMaxBytes(size) ?? 0;

const MIB = 1024 * 1024;

/**
 * The net on the Gateway itself (spec section 9.11). A ceiling under what the
 * Gateway holds would have it killed at once: the one in force stays, or the
 * default when there is none yet.
 */
export function createMemoryCeiling({
  platform,
  log,
}: {
  platform: Platform;
  log: Logger;
}): MemoryCeiling {
  let status: CeilingStatus = {};

  return {
    status: () => status,
    async apply(configured) {
      if (platform.isolation !== 'cgroup') return;
      const asked = configured ?? DEFAULT_GATEWAY_MEMORY_MAX;
      const { inForce, error: lastError } = status;
      // A write that failed may still have changed `memory.max`, when only
      // `memory.swap.max` was refused: the leaf is written again.
      if (
        lastError === undefined &&
        inForce !== undefined &&
        bytesOf(asked) === bytesOf(inForce)
      ) {
        status = { inForce };
        return;
      }
      const used = await platform.gatewayUsedMemoryBytes();
      let wanted = asked;
      let tooLow: CeilingStatus['tooLow'];
      if (used !== undefined && bytesOf(asked) < used) {
        tooLow = { asked, used: `${Math.ceil(used / MIB)}M` };
        log.warn('gateway.memory_max_too_low', tooLow);
        // A new leaf has no earlier ceiling to keep.
        if (inForce !== undefined) {
          status = { inForce, tooLow, error: lastError };
          return;
        }
        wanted = DEFAULT_GATEWAY_MEMORY_MAX;
      }
      // A failed write is a Problem, not a crash: the Gateway runs without its net.
      try {
        await platform.limitGatewayMemory(bytesOf(wanted));
        status = { inForce: wanted, tooLow };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        status = { inForce, tooLow, error: message };
        log.warn('gateway.memory_limit_failed', { message });
      }
    },
  };
}

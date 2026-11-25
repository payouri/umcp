import type { Platform } from '../platform.ts';
import { serve } from './serve.ts';
import { spawn } from './spawn.ts';

export function createBunPlatform(): Platform {
  return { serve, spawn };
}

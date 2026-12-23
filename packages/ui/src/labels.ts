import type { ServerState } from '@umcp/contracts';
import { z } from 'zod';
import type { StateVariant } from './components/ui/badge.tsx';

// The reasons of the contracts schemas reach the forms as they are: without
// this they are English. The gateway has its own zod and stays untouched.
z.config(z.locales.fr());

/** The color of each state, the same in a list row and on a server's page. */
export const STATE_VARIANTS: Record<ServerState, StateVariant> = {
  sleeping: 'idle',
  starting: 'warning',
  running: 'success',
  stopping: 'warning',
  crashed: 'destructive',
  failed: 'destructive',
  config_missing: 'warning',
  invalid: 'destructive',
  disabled: 'idle',
};

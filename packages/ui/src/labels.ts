import type { RuntimeErrorLevel, ServerState } from '@umcp/contracts';
import { z } from 'zod';
import type { StateVariant } from './components/ui/badge.tsx';

// The reasons of the contracts schemas reach the forms as they are: without
// this they are English. The gateway has its own zod and stays untouched.
z.config(z.locales.fr());

/** The French term of each state (spec section 9.7). */
export const STATE_LABELS: Record<ServerState, string> = {
  sleeping: 'Endormi',
  starting: 'Démarrage',
  running: 'Actif',
  stopping: 'Arrêt',
  crashed: 'Arrêt inattendu',
  failed: 'En échec',
  config_missing: 'Config manquante',
  invalid: 'Invalide',
  disabled: 'Désactivé',
};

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

/** The French term of each level of a Runtime error. */
export const LEVEL_LABELS: Record<RuntimeErrorLevel, string> = {
  error: 'erreur',
  critical: 'critique',
  alert: 'alerte',
  emergency: 'urgence',
};

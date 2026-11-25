import type { RuntimeErrorLevel, ServerState } from '@umcp/contracts';
import { z } from 'zod';

// The reasons of the contracts schemas reach the forms as they are: without
// this they are English. The gateway has its own zod and stays untouched.
z.config(z.locales.fr());

/** The French term of each state (spec section 9.7). */
export const STATE_LABELS: Record<ServerState, string> = {
  sleeping: 'Endormi',
  starting: 'Démarrage',
  running: 'Actif',
  stopping: 'Arrêt',
  crashed: 'Crashé',
  failed: 'En échec',
  config_missing: 'Config manquante',
  invalid: 'Invalide',
  disabled: 'Désactivé',
};

/** The French term of each level of a Runtime error. */
export const LEVEL_LABELS: Record<RuntimeErrorLevel, string> = {
  error: 'erreur',
  critical: 'critique',
  alert: 'alerte',
  emergency: 'urgence',
};

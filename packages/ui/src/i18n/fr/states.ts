import type { RuntimeErrorLevel, ServerState } from '@umcp/contracts';

/** The words every screen says of a server: its state, a level, a moment. */
export const states = {
  /** The French term of each state (spec section 9.7). */
  server: {
    sleeping: 'Endormi',
    starting: 'Démarrage',
    running: 'Actif',
    stopping: 'Arrêt',
    crashed: 'Arrêt inattendu',
    failed: 'En échec',
    config_missing: 'Config manquante',
    invalid: 'Invalide',
    disabled: 'Désactivé',
  } satisfies Record<ServerState, string>,
  level: {
    error: 'erreur',
    critical: 'critique',
    alert: 'alerte',
    emergency: 'urgence',
  } satisfies Record<RuntimeErrorLevel, string>,
  justNow: "à l'instant",
  secondsAgo: (count: number) => `il y a ${count} s`,
  minutesAgo: (count: number) => `il y a ${count} min`,
  hoursAgo: (count: number) => `il y a ${count} h`,
  daysAgo: (count: number) => `il y a ${count} j`,
};

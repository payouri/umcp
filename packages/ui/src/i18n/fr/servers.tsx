import type { ReactNode } from 'react';
import { plural } from '../plural.ts';

/** The server list, the page of a server, its removal and the package updates. */
export const servers = {
  title: 'Serveurs',
  summary: (count: number, running: number) =>
    `${plural('fr', count, { one: `${count} serveur`, other: `${count} serveurs` })}, ${plural('fr', running, { one: `${running} actif`, other: `${running} actifs` })}`,
  add: 'Ajouter',
  empty: 'Aucun serveur dans la Config.',
  emptyHint:
    'Ajoutez un serveur MCP : le Gateway le lance au premier appel d’une Session, puis l’arrête quand plus personne ne s’en sert.',
  addOne: 'Ajouter un serveur',
  ram: 'RAM',
  containerRam: 'RAM conteneur',
  containerRamHint:
    'Lue dans la cgroup du conteneur (memory.current) : elle compte le cache de pages, donc elle dépasse le PSS des autres serveurs.',
  mib: (size: number) => `${size} Mio`,
  tools: 'Tools',
  calls: 'Appels en cours',
  crashes: 'Crashs',
  lastError: (when: string) => `dernière erreur ${when}`,
  restart: 'Relancer',
  stop: 'Arrêter',
  enableNamed: (name: string) => `Activer ${name}`,
  disableNamed: (name: string) => `Désactiver ${name}`,
  restartNamed: (name: string) => `Relancer ${name}`,
  stopNamed: (name: string) => `Arrêter ${name}`,
  restarted: (name: string) => `${name} relancé.`,
  dismiss: (name: string) => `Fermer l'erreur de ${name}`,
  actionFailed: {
    restart: (name: string) => `Impossible de relancer ${name}.`,
    stop: (name: string) => `Impossible de arrêter ${name}.`,
    enable: (name: string) => `Impossible de activer ${name}.`,
    disable: (name: string) => `Impossible de désactiver ${name}.`,
  },
  reason: {
    failed: (crashes: number) =>
      `${crashes} crashs de suite : le Gateway ne le relance plus et les appels échouent tout de suite. Relancer le remet en route.`,
    crashed: (crash: number, limit: number) =>
      `Arrêté sans qu’on le demande : le Gateway le relance après un délai (crash ${crash} sur ${limit}).`,
    invalid: 'L’entrée est invalide : corrigez-la ci-dessous.',
    disabled: 'Désactivé : il ne fournit aucun tool.',
    sleeping: 'Endormi : il démarre au prochain appel.',
    running: 'Actif.',
    starting: 'Démarrage en cours.',
    stopping: 'Arrêt en cours.',
    /** The names come in parts, set in mono by the header. */
    missing: <Part,>(
      count: number,
      names: readonly Part[],
    ): (Part | string)[] => [
      count > 1 ? 'Secrets absents ou vides : ' : 'Secret absent ou vide : ',
      ...names,
      '. Le serveur n’a jamais été lancé.',
    ],
    missingUnnamed: 'Secret absent ou vide. Le serveur n’a jamais été lancé.',
    discoveryFailed:
      'La Découverte, qui lance le serveur pour lire ses tools, a échoué : aucun tool exposé.',
  },
  cause: (cause: ReactNode): ReactNode => <>Cause : {cause}</>,
  lastCrashAt: (when: string, cause: string) =>
    `Dernier crash ${when} : ${cause}.`,
  inARow: (count: number) =>
    plural('fr', count, {
      one: `${count} crash de suite.`,
      other: `${count} crashs de suite.`,
    }),
  noStderr: 'Le process n’a rien écrit sur stderr.',
  stderrGone: 'Pas de sortie d’erreur gardée : le serveur a redémarré depuis.',
  stderr: 'Fin de stderr',
  copy: 'Copier',
  copyStderr: 'Copier la fin de stderr',
  stderrCopied: 'Fin de stderr copiée.',
  copyFailed: 'Impossible de copier.',
  snapshot: 'Instantané',
  snapshotHint:
    'La liste des tools que le Gateway garde pour répondre aux Sessions sans lancer le serveur. La Découverte lance le serveur pour la mettre à jour.',
  snapshotAge: (tools: number, when: string) =>
    `${plural('fr', tools, { one: `${tools} tool`, other: `${tools} tools` })}, dernière Découverte ${when}`,
  recentErrors: 'Erreurs récentes',
  errorsUnread: 'Impossible de lire les erreurs d’exécution.',
  errorLine: (when: string, level: string) => `${when}, niveau ${level}`,
  callToken: (name: ReactNode): ReactNode => <>Jeton {name}</>,
  unknownToken: 'inconnu',
  history: 'Ce qui s’est passé',
  lastCrash: 'Dernier crash',
  nothing: {
    crash: 'aucun crash',
    errors: 'aucune erreur d’exécution',
    calls: 'aucun appel en cours',
    snapshot: 'pas encore découvert',
  },
  nothingLine: (line: string) => `${line}.`,
  entry: 'Entrée de la Config',
  fold: 'Replier l’entrée',
  edit: 'Modifier l’entrée',
  removeHint: 'Retirer l’entrée de la Config, et des Profils qui la listent.',
  remove: 'Retirer',
  unknownServer: (name: string) => `Aucun serveur ne s’appelle ${name}.`,
  removal: {
    title: (name: ReactNode): ReactNode => <>Retirer {name} de la Config ?</>,
    profilesUnread: 'Impossible de lire les Profils : retrait refusé.',
    noProfile: 'Aucun Profil ne liste ce serveur.',
    touched: (count: number, names: ReactNode): ReactNode => (
      <>
        {count > 1 ? 'Profils touchés' : 'Profil touché'} : {names}. Le serveur
        en sera retiré.
      </>
    ),
    emptied: (count: number, names: ReactNode): ReactNode =>
      count > 1 ? (
        <>Les Profils {names} deviendront vides.</>
      ) : (
        <>Le Profil {names} deviendra vide.</>
      ),
    confirm: 'Confirmer le retrait',
    stale: (name: string) =>
      `L'entrée ${name} a changé depuis que la page l'a lue. Réessayez.`,
    failed: (name: string) => `Impossible de retirer ${name}.`,
  },
  updates: {
    title: 'Mises à jour des paquets',
    check: 'Vérifier les mises à jour',
    hint: "La Version par défaut d'un paquet est celle que lancent toutes les entrées qui le citent sans version. L'accepter ici la change pour toutes.",
    checkFailed: 'Impossible de vérifier les mises à jour.',
    dismissCheck: "Fermer l'erreur de vérification",
    none: 'Aucune mise à jour proposée.',
    followedBy: (entries: string) => `Suivie par ${entries}`,
    followedByPublished: (entries: string, date: string) =>
      `Suivie par ${entries}, publiée le ${date}`,
    update: (change: string) => `mettre à jour ${change}`,
    updateNamed: (name: string, change: string) =>
      `Mettre à jour ${name} ${change}`,
    failed: (name: string) => `Impossible de mettre à jour ${name}.`,
  },
};

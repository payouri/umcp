/** Why a server stopped or could not be launched, and the Runtime errors of a Module. */
export const runtime = {
  alert: {
    auth_rejected: (module: string) =>
      `Module ${module} : l'API a refusé la clé (401)`,
    unreachable: (module: string) => `Module ${module} : l'API est injoignable`,
    upstream_error: (module: string) =>
      `Module ${module} : l'API a répondu par une erreur serveur (5xx)`,
    contract_mismatch: (module: string) =>
      `Module ${module} : la réponse de l'API ne suit plus le contrat`,
    contract_mismatch_tool: (module: string, tool: string) =>
      `Module ${module} : la réponse de l'API ne suit plus le contrat (tool ${tool})`,
  },
  npmFailed: (pkg: string) =>
    `L’installation npm de ${pkg} a échoué (sans code de sortie).`,
  npmFailedWith: (pkg: string, code: string) =>
    `L’installation npm de ${pkg} a échoué (code ${code}).`,
  uvFailed: (pkg: string) =>
    `L’installation uv de ${pkg} a échoué (sans code de sortie).`,
  uvFailedWith: (pkg: string, code: string) =>
    `L’installation uv de ${pkg} a échoué (code ${code}).`,
  npmIncomplete: (pkg: string, path: string) =>
    `L’installation npm de ${pkg} est incomplète : il manque ${path}.`,
  downloadFailed: (what: string, cause: string) =>
    `Le téléchargement de ${what} a échoué : ${cause}`,
  extractionFailed: (what: string) =>
    `L’extraction de ${what} a échoué (sans code de sortie).`,
  extractionFailedWith: (what: string, code: string) =>
    `L’extraction de ${what} a échoué (code ${code}).`,
  noBuild: (what: string, platform: string) =>
    `${what} n’existe pas pour la plateforme ${platform}.`,
  noLatest: (name: string) => `La dernière version de ${name} est introuvable.`,
  noDigest: (image: string, cause: string) =>
    `Le digest docker de ${image} est introuvable : ${cause}`,
  noExecutable: (bin: string, packages: string) =>
    `Aucun exécutable nommé ${bin} dans ${packages}.`,
  severalExecutables: (name: string, bin: string) =>
    `${name} a plusieurs exécutables et aucun ne s’appelle ${bin} : nommez celui à lancer après -p.`,
  declaresNoExecutable: (name: string) =>
    `${name} ne déclare aucun exécutable.`,
  noDockerSocket: (host: string, socket: string) =>
    `Docker a besoin de son socket, qui n’est pas monté : montez ${host} de l’hôte sur ${socket}.`,
  crashesNoPing: (count: string) =>
    `${count} crashs de suite, le dernier parce que le serveur ne répondait plus aux pings.`,
  crashesSignal: (count: string, signal: string) =>
    `${count} crashs de suite, le dernier sur le signal ${signal}.`,
  crashesCode: (count: string, code: string) =>
    `${count} crashs de suite, le dernier avec le code de sortie ${code}.`,
  crashesStart: (count: string, cause: string) =>
    `${count} crashs de suite, le dernier au démarrage. ${cause}`,
  crashCause: {
    exit: 'le process s’est arrêté',
    hang: 'le serveur ne répondait plus aux pings',
    start: 'échec au démarrage',
  },
  /** The two requests come in parts, set in mono by the header. */
  afterProbe: {
    silence: <Part>(
      probe: Part,
      start: Part,
      cause: string,
    ): (Part | string)[] => [
      'n’a pas répondu à ',
      probe,
      ', puis a échoué sur ',
      start,
      ` : ${cause}`,
    ],
    exit: <Part>(
      probe: Part,
      start: Part,
      cause: string,
    ): (Part | string)[] => [
      's’est arrêté sur ',
      probe,
      ', puis a échoué sur ',
      start,
      ` : ${cause}`,
    ],
  },
  signal: (signal: string) => `signal ${signal}`,
  exitCode: (code: number) => `code de sortie ${code}`,
  /** The reason under a row of the list. */
  failedRow: (count: number) => `${count} crashs de suite`,
  failedRowLast: (count: number, cause: string) =>
    `${count} crashs de suite, le dernier : ${cause}`,
  crashedRow: (cause: string, when: string) => `${cause}, ${when}`,
};

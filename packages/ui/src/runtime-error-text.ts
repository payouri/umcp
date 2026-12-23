import type { RuntimeError } from '@umcp/contracts';

/**
 * How a Runtime error reads: the known codes of a Module name the Module, any
 * other notification shows the text the server sent.
 */
export function describeRuntimeError({ alert, message }: RuntimeError): string {
  if (alert === undefined) return message;
  const { module, reason, tool } = alert;
  switch (reason) {
    case 'auth_rejected':
      return `Module ${module} : l'API a refusé la clé (401)`;
    case 'unreachable':
      return `Module ${module} : l'API est injoignable`;
    case 'upstream_error':
      return `Module ${module} : l'API a répondu par une erreur serveur (5xx)`;
    case 'contract_mismatch':
      return `Module ${module} : la réponse de l'API ne suit plus le contrat${tool === undefined ? '' : ` (tool ${tool})`}`;
  }
}

type Rule = readonly [RegExp, (match: RegExpExecArray) => string];

/** The causes `launch/managed.ts`, `launch/preflight.ts` and the supervisor write. */
const CAUSES: readonly Rule[] = [
  [
    /^npm install of (.+) failed \(no exit code\)$/,
    ([, pkg = '']) =>
      `L’installation npm de ${pkg} a échoué (sans code de sortie).`,
  ],
  [
    /^npm install of (.+) failed \((.+)\)$/,
    ([, pkg = '', code = '']) =>
      `L’installation npm de ${pkg} a échoué (code ${code}).`,
  ],
  [
    /^uv tool install of (.+) failed \(no exit code\)$/,
    ([, pkg = '']) =>
      `L’installation uv de ${pkg} a échoué (sans code de sortie).`,
  ],
  [
    /^uv tool install of (.+) failed \((.+)\)$/,
    ([, pkg = '', code = '']) =>
      `L’installation uv de ${pkg} a échoué (code ${code}).`,
  ],
  [
    /^npm install of (.+) left no (.+)$/,
    ([, pkg = '', path = '']) =>
      `L’installation npm de ${pkg} est incomplète : il manque ${path}.`,
  ],
  [
    /^download of (.+) failed: ([\s\S]*)$/,
    ([, what = '', cause = '']) =>
      `Le téléchargement de ${what} a échoué : ${cause}`,
  ],
  [
    /^extraction of (.+) failed \(no exit code\)$/,
    ([, what = '']) =>
      `L’extraction de ${what} a échoué (sans code de sortie).`,
  ],
  [
    /^extraction of (.+) failed \((.+)\)$/,
    ([, what = '', code = '']) =>
      `L’extraction de ${what} a échoué (code ${code}).`,
  ],
  [
    /^no (.+) build for (.+)$/,
    ([, what = '', platform = '']) =>
      `${what} n’existe pas pour la plateforme ${platform}.`,
  ],
  [
    /^cannot resolve the latest version of (.+)$/,
    ([, name = '']) => `La dernière version de ${name} est introuvable.`,
  ],
  [
    /^cannot resolve the digest of (\S+): ([\s\S]*)$/,
    ([, image = '', cause = '']) =>
      `Le digest docker de ${image} est introuvable : ${cause}`,
  ],
  [
    /^no executable named (.+) in (.+)$/,
    ([, bin = '', packages = '']) =>
      `Aucun exécutable nommé ${bin} dans ${packages}.`,
  ],
  [
    /^(.+) has several executables and none is named (.+): name the one to run after -p$/,
    ([, name = '', bin = '']) =>
      `${name} a plusieurs exécutables et aucun ne s’appelle ${bin} : nommez celui à lancer après -p.`,
  ],
  [
    /^(.+) declares no executable$/,
    ([, name = '']) => `${name} ne déclare aucun exécutable.`,
  ],
  [
    /^docker needs the Docker socket, which is not mounted: mount (\S+) of the host at (.+)$/,
    ([, host = '', socket = '']) =>
      `Docker a besoin de son socket, qui n’est pas monté : montez ${host} de l’hôte sur ${socket}.`,
  ],
  [
    /^(\d+) crashes in a row, the last one because it stopped answering pings$/,
    ([, count = '']) =>
      `${count} crashs de suite, le dernier parce que le serveur ne répondait plus aux pings.`,
  ],
  [
    /^(\d+) crashes in a row, the last one because it was ended by (\S+)$/,
    ([, count = '', signal = '']) =>
      `${count} crashs de suite, le dernier sur le signal ${signal}.`,
  ],
  [
    /^(\d+) crashes in a row, the last one because it exited with code (\S+)$/,
    ([, count = '', code = '']) =>
      `${count} crashs de suite, le dernier avec le code de sortie ${code}.`,
  ],
  [
    /^(\d+) crashes in a row, the last one because it failed to start: ([\s\S]*)$/,
    ([, count = '', cause = '']) =>
      `${count} crashs de suite, le dernier au démarrage. ${describeCause(cause)}`,
  ],
];

/**
 * Why a server could not be launched or kept running. A cause nobody listed
 * comes from the server or the system: it is quoted, or nothing could be
 * diagnosed.
 */
export function describeCause(cause: string): string {
  for (const [pattern, text] of CAUSES) {
    const match = pattern.exec(cause);
    if (match !== null) return text(match);
  }
  return cause;
}

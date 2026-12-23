import { plural } from '../plural.ts';

/** The global banner, the header's light and each Problem as the operator reads it. */
export const problems = {
  none: 'Aucun problème',
  unreachable: 'Gateway injoignable. Nouvel essai dans quelques secondes.',
  errors: (count: number) =>
    plural('fr', count, {
      one: `${count} erreur`,
      other: `${count} erreurs`,
    }),
  warnings: (count: number) =>
    plural('fr', count, {
      one: `${count} avertissement`,
      other: `${count} avertissements`,
    }),
  count: (count: number) =>
    plural('fr', count, {
      one: `${count} problème`,
      other: `${count} problèmes`,
    }),
  unseen: (count: number) =>
    plural('fr', count, {
      one: `${count} erreur d’exécution non vue`,
      other: `${count} erreurs d’exécution non vues`,
    }),
  /** For the live region: the Problems that appeared, at least one. */
  announcement: (lines: readonly string[]) =>
    `${lines.length === 1 ? 'Nouveau problème' : `${lines.length} nouveaux problèmes`} : ${lines.join(' ; ')}`,
  carrier: {
    config: 'Config',
    gateway: 'Gateway',
    entry: 'Entrée',
    profile: (name: string) => `Profil ${name}`.trim(),
    secret: (name: string) => `Secret ${name}`.trim(),
  },
  /** A lead, then what the Gateway quoted, with its place in the file if known. */
  quoted: (lead: string, quote: string) => `${lead} : ${quote}`,
  place: (lead: string, line: number, column: number) =>
    `${lead} (ligne ${line}, colonne ${column})`,
  lead: {
    config_unreadable: 'fichier de Config illisible',
    entry_invalid: 'entrée invalide',
    entry_failed: 'le serveur est en échec',
    setting_discarded: 'réglage écarté',
    profile_discarded: 'Profil écarté',
    default_versions_discarded: 'ligne de defaultVersions écartée',
    default_profile_discarded: 'defaultProfile écarté',
  },
  launchedWithWrapper:
    'la commande est lancée telle quelle, avec son wrapper, car ses options ne sont pas reconnues',
  memoryMaxIgnored: 'memoryMax est ignoré en mode groupe de processus',
  gatewayMemoryMaxIgnored:
    'gatewayMemoryMax est ignoré en mode groupe de processus',
  secretTooShort:
    'ce Secret est très court : il est masqué, mais une valeur courte peut apparaître par hasard dans un journal, le masquage n’est donc pas fiable',
  payloadsLogged:
    'les arguments et les résultats de chaque appel de tool sont écrits dans le journal (--log-payloads), masqués et coupés à 4 Kio',
  payloadsExported:
    'les arguments et les résultats de chaque appel de tool sont écrits dans le journal (--log-payloads) et envoyés au Collecteur, masqués et coupés à 4 Kio',
  collectorUnreachable: (endpoint: string, cause: string) =>
    `Collecteur injoignable à ${endpoint} : ${cause}`,
  collectorCause: {
    refused: 'connexion refusée',
    timeout: 'délai dépassé',
    http: (status: string) => `code HTTP ${status}`,
  },
  dockerMemoryReplaced: (written: string, max: string) =>
    `${written} est ignoré : memoryMax ${max} est passé à docker en -m à la place`,
  dockerMemoriesReplaced: (first: string, second: string, max: string) =>
    `${first} et ${second} sont ignorés : memoryMax ${max} est passé à docker en -m à la place`,
  dockerNameReplaced: (written: string, name: string) =>
    `--name ${written} est remplacé par ${name}, pour que l’arrêt et le nettoyage retrouvent le conteneur`,
  configMissing: (names: string, several: boolean) =>
    `${several ? 'les Secrets ou variables' : 'le Secret ou la variable'} ${names} ${several ? 'sont absents ou vides' : 'est absent ou vide'} : le serveur n’est pas lancé`,
  discoveryFailed: (cause: string) =>
    `découverte en échec, aucun tool exposé : ${cause}`,
  noTool: 'le serveur n’expose aucun tool',
  unknownKey: (key: string) => `clé inconnue ${key}, ignorée`,
  defaultProfileUnknown: (name: string) =>
    `defaultProfile.name ${name} n’est pas un Profil : /mcp expose tous les serveurs`,
  profileUnknownEntry: (names: string) =>
    `le Profil cite ${names}, qui n’est pas une entrée : il est servi avec les serveurs trouvés`,
  profileUnknownTool: (names: string) =>
    `le Profil masque ${names}, qu’aucun Instantané ne connaît comme tool : le masque s’applique si le tool apparaît`,
  profileUnknownSelectedTool: (names: string) =>
    `le Profil sélectionne ${names}, qu’aucun Instantané ne connaît comme tool : la Sélection s’applique si le tool apparaît`,
  profileHideAndOnly: (names: string) =>
    `le Profil masque et sélectionne sur ${names} : la Sélection s’applique, le masque de ce serveur est ignoré`,
  instructionsTruncated: (limit: string) =>
    `les instructions dépassent ${limit} caractères : les derniers serveurs sont coupés`,
  profileInstructionsTruncated: (limit: string) =>
    `les instructions du Profil dépassent ${limit} caractères : elles sont coupées`,
  secretPlaintext: (names: string, several: boolean) =>
    `${names} ${several ? 'ressemblent' : 'ressemble'} à un secret écrit en clair : à déplacer dans le Coffre`,
  otelSecretMissing: (names: string, several: boolean) =>
    several
      ? `les Secrets ${names}, cités par des en-têtes du Collecteur, sont absents ou vides : rien n’est envoyé au Collecteur`
      : `le Secret ${names}, cité par un en-tête du Collecteur, est absent ou vide : rien n’est envoyé au Collecteur`,
  otelSecretUnusable: (names: string, several: boolean) =>
    several
      ? `les Secrets ${names} contiennent un saut de ligne ou un caractère hors Latin-1, qu’un en-tête n’accepte pas : rien n’est envoyé au Collecteur`
      : `le Secret ${names} contient un saut de ligne ou un caractère hors Latin-1, qu’un en-tête n’accepte pas : rien n’est envoyé au Collecteur`,
  otelHeaderPlaintext: (header: string) =>
    `l’en-tête ${header} du Collecteur ressemble à un secret écrit en clair : créez un Secret, puis citez-le par \${secret:<nom>} dans la Config`,
  gatewayMemoryUnwritten: (kept: string, cause: string) =>
    `le memory.max du Gateway n’a pas pu être écrit, le plafond reste à ${kept} : ${cause}`,
  gatewayMemoryUncapped: (cause: string) =>
    `le memory.max du Gateway n’a pas pu être écrit, une fuite n’est donc pas plafonnée : ${cause}`,
  gatewayMemoryTooLow: (asked: string, used: string, kept: string) =>
    `gatewayMemoryMax ${asked} est sous les ${used} que le Gateway utilise : le plafond reste à ${kept}`,
  gatewayMemoryTooLowNoCeiling: (asked: string, used: string) =>
    `gatewayMemoryMax ${asked} est sous les ${used} que le Gateway utilise : aucun plafond n’est écrit`,
  secretInCommandLine: (names: string) =>
    `${names} : un Secret est développé dans la commande ou les arguments, sa valeur apparaît dans ps et /proc/<pid>/cmdline`,
  nameCollision: (name: string) =>
    `le nom exposé ${name} est déjà pris : le tool n’est pas exposé`,
  nameTooLong: (name: string, length: string, limit: string) =>
    `le nom exposé ${name} fait ${length} caractères, au-delà de la limite de ${limit}`,
  rootNotObject: 'la racine doit être un objet',
  serversNotObject: 'mcpServers doit être un objet',
  profileReserved: (name: string) =>
    `un Profil ne peut pas s’appeler ${name} : ce nom est réservé`,
  configSyntax: (code: string) => `syntaxe JSON incorrecte (${code})`,
  settingsNotObject:
    'settings doit être un objet : les valeurs par défaut s’appliquent.',
  settingDiscarded: (field: string, faults: string) =>
    `settings.${field} : ${faults} La valeur par défaut s’applique.`,
  profilesNotObject:
    'profiles doit être un objet : aucun Profil ne s’applique.',
  profileShape:
    'Un Profil est une liste de noms d’entrées, ou un objet avec servers, hide et instructions.',
  defaultVersionsNotObject:
    'defaultVersions doit être un objet : aucune ligne ne s’applique.',
  registryDropped: (registry: string) =>
    `defaultVersions.${registry} doit être un objet : tout le registre est écarté.`,
};

import { MIN_GATEWAY_MEMORY_MAX } from '@umcp/contracts';

/**
 * The validation faults, the editor's own and the ones `contracts` and the
 * Gateway write: what a paste, a field or the JSON view refuses.
 */
export const faults = {
  /** A reason and the field it is about. */
  at: (path: string, text: string) => `${path} : ${text}`,
  name: 'Lettres minuscules, chiffres et tirets, 32 caractères au plus.',
  version: 'Une version exacte, sans intervalle ni tag.',
  duration: 'Une durée comme 30s, 5m ou 1h.',
  durationOrNever:
    'Une durée comme 30s, 5m ou 1h, ou never pour ne jamais arrêter le serveur.',
  durationBounds: 'Une durée entre 1ms et 596h.',
  size: 'Une taille comme 512M ou 1G.',
  gatewayMemory: `Il faut un nombre suivi de M ou G, ${MIN_GATEWAY_MEMORY_MAX} au moins.`,
  httpUrl: 'Une URL en http ou https.',
  headerValue:
    'Un en-tête n’accepte ni saut de ligne ni caractère hors Latin-1.',
  invalid: 'Valeur invalide.',
  text: 'Un texte est attendu.',
  list: 'Une liste est attendue.',
  yesNo: 'Oui ou non est attendu : true ou false.',
  commandRequired: 'La commande est obligatoire.',
  secretInCommand:
    'Un Secret ne peut pas aller dans la commande ni les arguments : passez-le par une variable d’environnement.',
  wholeReference:
    'La référence doit occuper toute la valeur et nommer un Secret valide.',
  environmentReference:
    'Les références à l’environnement ne sont pas prises en charge : utilisez `${secret:…}`.',
  dockerRelay: (option: string) =>
    `L’option docker run ${option} coupe le relais stdio : le serveur MCP parle sur l’entrée et la sortie du conteneur. Retirez ${option}.`,
  rangeOrTag: (written: string, version: string, fix: string) =>
    `${written} : seule une version exacte ou latest est prise en charge, et « ${version} » est un intervalle ou un tag. Écrivez ${fix}.`,
  inexactVersion: (written: string, fix: string) =>
    `${written} : seule une version exacte ou latest est prise en charge. Écrivez ${fix}.`,
  emptyVariableName: 'un nom de variable est vide',
  duplicateVariable: 'variable en double',
  secretName: (name: string) => `« ${name} » n'est pas un nom de Secret valide`,
  fillForVault: 'valeur à remplir pour le Coffre',
  fillOrDelete: 'valeur à remplir, ou ligne à supprimer',
  typeInClear: 'saisissez la valeur en clair',
  jsonNotObject: 'Le JSON doit être un objet.',
  jsonWithEnv:
    "`env` ne s'écrit pas dans le JSON : utilisez le tableau des variables.",
  nameTakenInList: 'Une autre entrée de la liste porte ce nom : changez-le.',
  nameTaken: 'Ce nom existe déjà : changez-le.',
  /** The names of Secrets, Jetons and Profiles: the help, then the one thing to correct. */
  names: {
    /** The characters each rule takes, to open a sentence. */
    characters: {
      secret: 'Lettres sans accent, chiffres, _ . / -',
      server: 'Minuscules sans accent, chiffres, tirets',
    },
    help: (characters: string, limit: number) =>
      `${characters}, ${limit} caractères au plus.`,
    invisible: (code: string) => `Retirez le caractère invisible ${code}.`,
    space: (characters: string) => `Retirez l'espace. ${characters} seulement.`,
    refused: (character: string, characters: string) =>
      `Retirez «\u00a0${character}\u00a0». ${characters} seulement.`,
    tooLong: (limit: number) =>
      `Raccourcissez le nom : ${limit} caractères au plus.`,
    start: 'Commencez par une lettre ou un chiffre.',
  },
  paste: {
    unreadable: (cause: string) => `JSON illisible : ${cause}`,
    notObject: 'Le collage doit être un objet JSON.',
    empty: 'Aucune entrée dans le collage.',
    entryNotObject: (name: string) =>
      `L'entrée « ${name} » n'est pas un objet.`,
    inEntry: (name: string, cause: string) => `Entrée « ${name} » : ${cause}`,
    stdioOnly:
      'seuls les serveurs lancés par une commande (stdio) sont pris en charge.',
    envShape:
      "`env` n'est pas un objet de textes ou d'objets de textes : réparez-le à la main dans le fichier.",
    renamed: (written: string, name: string) =>
      `Le nom « ${written} » ne suit pas la règle des noms : « ${name} » est proposé.`,
    argsVariable: (index: string) =>
      `args.${index} contient une variable \${…} : le Gateway la remplace depuis l'env du serveur, pas depuis le sien.`,
  },
};

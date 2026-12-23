import type { ReactNode } from 'react';
import type {
  ExposureMode,
  ProfileNameFault,
  ToolNature,
} from '../../profiles-model.ts';
import { plural } from '../plural.ts';

const results = (count: number) =>
  plural('fr', count, {
    one: `${count} résultat`,
    other: `${count} résultats`,
  });

const allResults = (count: number) =>
  plural('fr', count, {
    one: `${count} résultat`,
    other: `les ${count} résultats`,
  });

/**
 * The words of each mode: its name, its choice, the state of a tool in it,
 * the filters and the bulk actions. A Sélection keeps tools, a Masque hides them.
 */
const modes: Record<
  ExposureMode,
  {
    name: string;
    choice: string;
    shown: string;
    left: string;
    filters: Record<'visible' | 'hidden', string>;
    showResults: (count: number) => string;
    hideResults: (count: number) => string;
  }
> = {
  mask: {
    name: 'Masque',
    choice: 'Tout sauf les masqués',
    shown: 'visible',
    left: 'masqué',
    filters: { visible: 'Visibles', hidden: 'Masqués' },
    showResults: (count) => `Afficher ${allResults(count)}`,
    hideResults: (count) => `Masquer ${allResults(count)}`,
  },
  selection: {
    name: 'Sélection',
    choice: 'Seulement ceux choisis',
    shown: 'retenu',
    left: 'hors Sélection',
    filters: { visible: 'Retenus', hidden: 'Hors Sélection' },
    showResults: (count) => `Retenir ${allResults(count)}`,
    hideResults: (count) => `Écarter ${allResults(count)}`,
  },
};

/** An `invalid` name is said by `nameFault`, from `faults.names`. */
const nameFaults: Record<Exclude<ProfileNameFault, 'invalid'>, string> = {
  empty: 'Donnez un nom au Profil.',
  reserved: 'Le nom all est réservé : il désigne tous les Serveurs.',
  taken: 'Un Profil porte déjà ce nom.',
};

const natures: Record<ToolNature, string> = {
  read: 'Lecture',
  write: 'Écriture',
  destructive: 'Destructif',
  other: 'Autre',
};

/** The Profiles section of the dashboard and the page of a Profile. */
export const profiles = {
  title: 'Profils',
  compose: 'Composer',
  composeProfile: (name: string) => `Composer ${name}`,
  noMember: 'Aucun serveur dans le Profil.',
  defaultProfile: 'Profil par défaut',
  noDefault: 'Aucun',
  defaultEnabledSwitch: 'Profil par défaut actif',
  defaultEnabled: 'Actif',
  defaultHelp: (endpoint: ReactNode) => (
    <>
      Le Profil que voit une Session branchée sur {endpoint} sans en choisir un.
      Désactivé ou non défini, elle voit les tools de tous les serveurs.
    </>
  ),
  newProfile: 'Nouveau Profil',
  create: 'Créer le Profil',
  dismissError: "Fermer l'erreur des Profils",
  unreadable:
    'Les Profils ne se lisent pas. Nouvel essai dans quelques secondes.',
  none: 'Aucun Profil dans la Config.',
  nameFaults,

  stale: 'Le Profil a changé entre-temps : la liste est relue.',
  conflict:
    'Un Profil porte déjà ce nom, ou le fichier de Config est en erreur.',
  writeFailed: "L'écriture a échoué. La liste est relue.",

  toolsVisible: (total: number) =>
    plural('fr', total, { one: 'tool visible', other: 'tools visibles' }),
  missingSnapshots: (count: number, names: ReactNode) => (
    <>
      Sans Instantané, la liste des tools que le Gateway garde : {names}.{' '}
      {plural('fr', count, {
        one: 'Ses tools ne sont pas comptés.',
        other: 'Leurs tools ne sont pas comptés.',
      })}
    </>
  ),

  delete: (name: string) => `Supprimer ${name}`,
  members: 'Serveurs du Profil',
  noServer: 'Aucun serveur dans la Config.',
  absent: 'absent de la Config',
  memberBox: (server: string) => `${server} dans le Profil`,
  pickServer: 'Cochez un serveur pour choisir ses tools.',
  notMember: (server: ReactNode) => <>{server} n'est pas dans ce Profil</>,
  notMemberTools: (count: number) =>
    plural('fr', count, {
      one: `Une Session sur ce Profil ne voit pas son tool.`,
      other: `Une Session sur ce Profil ne voit aucun de ses ${count} tools.`,
    }),
  absentMember: (server: ReactNode) => <>{server} n'est pas dans la Config</>,
  absentMemberHelp:
    'Une Session sur ce Profil ne reçoit aucun tool de ce serveur. Décochez-le pour le retirer du Profil.',
  addServer: (server: string) => `Ajouter ${server} au Profil`,
  instructionsEntry: 'Instructions',
  instructionsAssembled: 'Assemblées des serveurs',
  instructionsWritten: 'Écrites à la main',
  instructionsTooLong: 'Trop longues',
  instructions: 'Instructions du Profil',
  instructionsPlaceholder:
    'Vide : Claude Code reçoit le texte assemblé des Serveurs.',
  characters: (count: number, limit: number) =>
    `${count} / ${limit} caractères`,
  overLimit: (limit: number) =>
    `Raccourcissez les instructions : ${limit} caractères au plus.`,
  assembledLead: 'Texte assemblé, reçu tant que le champ est vide :',
  nothingAssembled: "Aucun Serveur du Profil ne donne d'instructions.",
  useAssembled: 'Revenir au texte assemblé',
  changedElsewhere:
    "Le Profil a changé ailleurs depuis que vous l'avez ouvert. Vos changements restent ici ; relire le Profil les abandonne.",
  reread: 'Relire le Profil',
  changes: (count: number) =>
    plural('fr', count, {
      one: `${count} changement`,
      other: `${count} changements`,
    }),
  save: 'Enregistrer',
  unsaved:
    'Les changements de ce Profil ne sont pas enregistrés : ils seront perdus.',
  deleteTitle: (name: ReactNode) => <>Supprimer le Profil {name} ?</>,
  deleteDescription:
    'Les Serveurs qu’il liste restent dans la Config. Le Profil et ses instructions seront perdus.',
  confirmDelete: 'Confirmer la suppression',
  stateUnreadable:
    "L'état du Gateway ne se lit pas. Nouvel essai dans quelques secondes.",
  allHasNoPage: 'Le Profil all désigne tous les Serveurs : il n’a pas de page.',
  unknown: (name: string) => `Aucun Profil ne s’appelle ${name}.`,

  modes,
  natures,
  allTools: 'Tous',
  changedTools: 'Modifiés',
  results,
  noSnapshotCount: 'sans Instantané',
  show: 'Afficher',
  changed: 'modifié',
  declared: 'déclaré par le serveur',
  fromName: "d'après le nom",
  expand: (name: string) => `Déplier la description de ${name}`,
  collapse: (name: string) => `Replier la description de ${name}`,
  groupBox: (nature: string, server: string) => `${nature} de ${server}`,
  toolsOf: (server: string) => `Tools de ${server}`,
  object: 'Objet',
  otherObjects: 'autres',
  toolDetails: 'Détail du tool',
  modeLegend: (server: ReactNode) => <>Mode de {server}</>,
  laterTools: (server: ReactNode) => (
    <>
      Un tool que {server} ajoutera plus tard sera visible en Masque, et restera
      hors du Profil en Sélection tant qu'il n'y est pas retenu.
    </>
  ),
  modeWaits:
    "Le mode se change une fois l'Instantané lu : sans lui, la page ne sait pas quels tools garder visibles.",
  unlistedSelected: 'Retenus sans tool',
  unlistedSelectedHelp: (server: ReactNode) => (
    <>
      Aucun Instantané de {server} ne liste ces noms : ils n'exposent rien, et
      la Sélection s'applique si le tool apparaît.
    </>
  ),
  removeFromSelection: (name: string) => `Retirer ${name} de la Sélection`,
  remove: 'Retirer',
  notDiscovered:
    "Pas encore d'Instantané, la liste des tools que le Gateway garde : la Découverte, qui lance le serveur pour la lire, n'a pas abouti.",
  emptySnapshot: "Aucun tool dans l'Instantané.",
  search: 'Rechercher un tool',
  searchPlaceholder: "Nom, nom d'origine ou description",
  filter: 'Filtre',
  noMatch: 'Aucun tool ne correspond à cette recherche.',
  clearSearch: 'Effacer la recherche',
  unlistedHidden: 'Masqués sans switch',
  unlistedHiddenHelp:
    "Aucun switch ne montre ces noms : aucun Instantané d'un Serveur du Profil ne les liste, ou leur serveur est en Sélection, qui ignore le Masque.",
  removeFromMaskName: (name: string) => `Retirer ${name} du masque`,
  removeFromMask: 'Retirer du masque',
};

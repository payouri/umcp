import type { profiles as french } from '../fr/profiles.tsx';
import { plural } from '../plural.ts';

const results = (count: number) =>
  plural('en', count, { one: `${count} result`, other: `${count} results` });

const allResults = (count: number) =>
  plural('en', count, {
    zero: '0 results',
    one: `${count} result`,
    other: `all ${count} results`,
  });

export const profiles: typeof french = {
  title: 'Profiles',
  compose: 'Compose',
  composeProfile: (name) => `Compose ${name}`,
  noMember: 'No server in this profile.',
  defaultProfile: 'Default profile',
  noDefault: 'None',
  defaultEnabledSwitch: 'Default profile enabled',
  defaultEnabled: 'Enabled',
  defaultHelp: (endpoint) => (
    <>
      The profile a session connected to {endpoint} gets when it picks none.
      When it is disabled or unset, the session sees the tools of every server.
    </>
  ),
  newProfile: 'New profile',
  create: 'Create profile',
  dismissError: 'Dismiss the profile error',
  unreadable: 'Cannot read the profiles. Trying again in a few seconds.',
  none: 'No profile in the Config.',
  nameFaults: {
    empty: 'Name the profile.',
    reserved: 'The name all is reserved: it stands for every server.',
    taken: 'A profile already has this name.',
  },

  stale: 'The profile changed in the meantime: the list was read again.',
  conflict: 'A profile already has this name, or the Config file has an error.',
  writeFailed: 'The write failed. The list was read again.',

  toolsVisible: (total) =>
    plural('en', total, { one: 'tool visible', other: 'tools visible' }),
  missingSnapshots: (count, names) => (
    <>
      No snapshot, the list of tools the Gateway keeps, for {names}.{' '}
      {plural('en', count, {
        one: 'Its tools are not counted.',
        other: 'Their tools are not counted.',
      })}
    </>
  ),

  delete: (name) => `Delete ${name}`,
  members: 'Servers in the profile',
  noServer: 'No server in the Config.',
  absent: 'not in the Config',
  memberBox: (server) => `${server} in the profile`,
  pickServer: 'Check a server to choose its tools.',
  notMember: (server) => <>{server} is not in this profile</>,
  notMemberTools: (count) =>
    plural('en', count, {
      one: 'A session on this profile does not see its tool.',
      other: `A session on this profile sees none of its ${count} tools.`,
    }),
  absentMember: (server) => <>{server} is not in the Config</>,
  absentMemberHelp:
    'A session on this profile gets no tool from this server. Uncheck it to take it out of the profile.',
  addServer: (server) => `Add ${server} to the profile`,
  instructionsEntry: 'Instructions',
  instructionsAssembled: 'Assembled from the servers',
  instructionsWritten: 'Written by hand',
  instructionsTooLong: 'Too long',
  instructions: 'Profile instructions',
  instructionsPlaceholder:
    'Empty: Claude Code gets the text assembled from the servers.',
  characters: (count, limit) => `${count} / ${limit} characters`,
  overLimit: (limit) =>
    `Shorten the instructions: ${limit} characters at most.`,
  assembledLead: 'Assembled text, sent while the field is empty:',
  nothingAssembled: 'No server in the profile gives instructions.',
  useAssembled: 'Go back to the assembled text',
  changedElsewhere:
    'The profile changed elsewhere since you opened it. Your changes are still here; reloading the profile discards them.',
  reread: 'Reload profile',
  changes: (count) =>
    plural('en', count, {
      one: `${count} change`,
      other: `${count} changes`,
    }),
  save: 'Save',
  unsaved: 'The changes to this profile are not saved: they will be lost.',
  deleteTitle: (name) => <>Delete the profile {name}?</>,
  deleteDescription:
    'The servers it lists stay in the Config. The profile and its instructions will be lost.',
  confirmDelete: 'Confirm deletion',
  stateUnreadable:
    'Cannot read the state of the Gateway. Trying again in a few seconds.',
  allHasNoPage: 'The profile all stands for every server: it has no page.',
  unknown: (name) => `No profile is named ${name}.`,

  modes: {
    mask: {
      name: 'Mask',
      choice: 'All but the hidden ones',
      shown: 'visible',
      left: 'hidden',
      filters: { visible: 'Visible', hidden: 'Hidden' },
      showResults: (count) => `Show ${allResults(count)}`,
      hideResults: (count) => `Hide ${allResults(count)}`,
    },
    selection: {
      name: 'Selection',
      choice: 'Only the chosen ones',
      shown: 'kept',
      left: 'not in the Selection',
      filters: { visible: 'Kept', hidden: 'Not kept' },
      showResults: (count) => `Keep ${allResults(count)}`,
      hideResults: (count) => `Drop ${allResults(count)}`,
    },
  },
  natures: {
    read: 'Read',
    write: 'Write',
    destructive: 'Destructive',
    other: 'Other',
  },
  allTools: 'All',
  changedTools: 'Changed',
  results,
  noSnapshotCount: 'no snapshot',
  show: 'Show',
  changed: 'changed',
  declared: 'declared by the server',
  fromName: 'guessed from the name',
  expand: (name) => `Expand the description of ${name}`,
  collapse: (name) => `Collapse the description of ${name}`,
  groupBox: (nature, server) => `${nature} tools of ${server}`,
  toolsOf: (server) => `Tools of ${server}`,
  object: 'Object',
  otherObjects: 'other',
  toolDetails: 'Tool details',
  modeLegend: (server) => <>Mode of {server}</>,
  laterTools: (server) => (
    <>
      A tool that {server} adds later will be visible with a Mask. With a
      Selection, it stays out of the profile until you keep it.
    </>
  ),
  modeWaits:
    'The mode can change once the snapshot is read: without it, this page cannot tell which tools to keep visible.',
  unlistedSelected: 'Kept without a tool',
  unlistedSelectedHelp: (server) => (
    <>
      No snapshot of {server} lists these names: they expose nothing, and the
      Selection applies if the tool appears.
    </>
  ),
  removeFromSelection: (name) => `Remove ${name} from the Selection`,
  remove: 'Remove',
  notDiscovered:
    'No snapshot yet, the list of tools the Gateway keeps: discovery, which starts the server to read it, did not succeed.',
  emptySnapshot: 'No tool in the snapshot.',
  search: 'Search tools',
  searchPlaceholder: 'Name, original name or description',
  filter: 'Filter',
  noMatch: 'No tool matches this search.',
  clearSearch: 'Clear search',
  unlistedHidden: 'Hidden without a switch',
  unlistedHiddenHelp:
    'No switch shows these names: no snapshot of a server in the profile lists them, or their server is in Selection, which ignores the Mask.',
  removeFromMaskName: (name) => `Remove ${name} from the Mask`,
  removeFromMask: 'Remove from the Mask',
};

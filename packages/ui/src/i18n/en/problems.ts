import type { problems as french } from '../fr/problems.ts';
import { plural } from '../plural.ts';

export const problems: typeof french = {
  none: 'No problems',
  unreachable: 'Gateway unreachable. Retrying in a few seconds.',
  errors: (count) =>
    plural('en', count, { one: `${count} error`, other: `${count} errors` }),
  warnings: (count) =>
    plural('en', count, {
      one: `${count} warning`,
      other: `${count} warnings`,
    }),
  count: (count) =>
    plural('en', count, {
      one: `${count} problem`,
      other: `${count} problems`,
    }),
  unseen: (count) =>
    plural('en', count, {
      one: `${count} unseen runtime error`,
      other: `${count} unseen runtime errors`,
    }),
  announcement: (lines) =>
    `${lines.length === 1 ? 'New problem' : `${lines.length} new problems`}: ${lines.join('; ')}`,
  carrier: {
    config: 'Config',
    gateway: 'Gateway',
    entry: 'Entry',
    profile: (name) => `Profile ${name}`.trim(),
    secret: (name) => `Secret ${name}`.trim(),
  },
  quoted: (lead, quote) => `${lead}: ${quote}`,
  place: (lead, line, column) => `${lead} (line ${line}, column ${column})`,
  lead: {
    config_unreadable: 'unreadable Config file',
    entry_invalid: 'invalid entry',
    entry_failed: 'the server has failed',
    setting_discarded: 'setting discarded',
    profile_discarded: 'Profile discarded',
    default_versions_discarded: 'defaultVersions line discarded',
    default_profile_discarded: 'defaultProfile discarded',
  },
  launchedWithWrapper:
    'the command is launched as written, with its wrapper, because its options are not recognized',
  memoryMaxIgnored: 'memoryMax is ignored in process group mode',
  gatewayMemoryMaxIgnored: 'gatewayMemoryMax is ignored in process group mode',
  secretTooShort:
    'this Secret is very short: it is masked, but a short value can show up in a log by chance, so masking is not reliable',
  payloadsLogged:
    'the arguments and results of every tool call are written to the log (--log-payloads), masked and cut at 4 KiB',
  payloadsExported:
    'the arguments and results of every tool call are written to the log (--log-payloads) and sent to the Collector, masked and cut at 4 KiB',
  collectorUnreachable: (endpoint, cause) =>
    `Collector unreachable at ${endpoint}: ${cause}`,
  collectorCause: {
    refused: 'connection refused',
    timeout: 'timed out',
    http: (status) => `HTTP code ${status}`,
  },
  dockerMemoryReplaced: (written, max) =>
    `${written} is ignored: memoryMax ${max} is passed to docker as -m instead`,
  dockerMemoriesReplaced: (first, second, max) =>
    `${first} and ${second} are ignored: memoryMax ${max} is passed to docker as -m instead`,
  dockerNameReplaced: (written, name) =>
    `--name ${written} is replaced by ${name}, so that stopping and cleanup find the container`,
  configMissing: (names, several) =>
    `${several ? 'the Secrets or variables' : 'the Secret or variable'} ${names} ${several ? 'are absent or empty' : 'is absent or empty'}: the server is not launched`,
  discoveryFailed: (cause) => `discovery failed, no tool exposed: ${cause}`,
  noTool: 'the server exposes no tool',
  unknownKey: (key) => `unknown key ${key}, ignored`,
  defaultProfileUnknown: (name) =>
    `defaultProfile.name ${name} is not a Profile: /mcp exposes every server`,
  profileUnknownEntry: (names) =>
    `the Profile cites ${names}, which is not an entry: it is served with the servers found`,
  profileUnknownTool: (names) =>
    `the Profile hides ${names}, which no Snapshot knows as a tool: the mask applies if the tool appears`,
  profileUnknownSelectedTool: (names) =>
    `the Profile selects ${names}, which no Snapshot knows as a tool: the Selection applies if the tool appears`,
  profileHideAndOnly: (names) =>
    `the Profile hides and selects on ${names}: the Selection applies, the mask of this server is ignored`,
  instructionsTruncated: (limit) =>
    `the instructions pass ${limit} characters: the last servers are cut`,
  profileInstructionsTruncated: (limit) =>
    `the instructions of the Profile pass ${limit} characters: they are cut`,
  secretPlaintext: (names, several) =>
    `${names} ${several ? 'look' : 'looks'} like a secret written in plain text: move to the Vault`,
  otelSecretMissing: (names, several) =>
    several
      ? `the Secrets ${names}, cited by headers of the Collector, are absent or empty: nothing is sent to the Collector`
      : `the Secret ${names}, cited by a header of the Collector, is absent or empty: nothing is sent to the Collector`,
  otelSecretUnusable: (names, several) =>
    several
      ? `the Secrets ${names} hold a line break or a character outside Latin-1, which a header does not accept: nothing is sent to the Collector`
      : `the Secret ${names} holds a line break or a character outside Latin-1, which a header does not accept: nothing is sent to the Collector`,
  otelHeaderPlaintext: (header) =>
    `the ${header} header of the Collector looks like a secret written in plain text: create a Secret, then cite it as \${secret:<name>} in the Config`,
  gatewayMemoryUnwritten: (kept, cause) =>
    `the memory.max of the Gateway could not be written, the ceiling stays at ${kept}: ${cause}`,
  gatewayMemoryUncapped: (cause) =>
    `the memory.max of the Gateway could not be written, so a leak is not capped: ${cause}`,
  gatewayMemoryTooLow: (asked, used, kept) =>
    `gatewayMemoryMax ${asked} is under the ${used} the Gateway uses: the ceiling stays at ${kept}`,
  gatewayMemoryTooLowNoCeiling: (asked, used) =>
    `gatewayMemoryMax ${asked} is under the ${used} the Gateway uses: no ceiling is written`,
  secretInCommandLine: (names) =>
    `${names}: a Secret is expanded into the command or the arguments, its value shows in ps and /proc/<pid>/cmdline`,
  nameCollision: (name) =>
    `the exposed name ${name} is already taken: the tool is not exposed`,
  nameTooLong: (name, length, limit) =>
    `the exposed name ${name} has ${length} characters, over the limit of ${limit}`,
  rootNotObject: 'the root must be an object',
  serversNotObject: 'mcpServers must be an object',
  profileReserved: (name) =>
    `a Profile cannot be named ${name}: the name is reserved`,
  configSyntax: (code) => `invalid JSON syntax (${code})`,
  settingsNotObject: 'settings must be an object: the defaults apply.',
  settingDiscarded: (field, faults) =>
    `settings.${field}: ${faults} The default applies.`,
  profilesNotObject: 'profiles must be an object: no Profile applies.',
  profileShape:
    'A Profile is a list of entry names, or an object with servers, hide and instructions.',
  defaultVersionsNotObject:
    'defaultVersions must be an object: no line applies.',
  registryDropped: (registry) =>
    `defaultVersions.${registry} must be an object: the whole registry is dropped.`,
};

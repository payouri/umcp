import { MIN_GATEWAY_MEMORY_MAX } from '@umcp/contracts';
import type { faults as french } from '../fr/faults.ts';

export const faults: typeof french = {
  at: (path, text) => `${path}: ${text}`,
  name: 'Lowercase letters, digits and hyphens, 32 characters at most.',
  version: 'An exact version, with no range or tag.',
  duration: 'A duration such as 30s, 5m or 1h.',
  durationOrNever:
    'A duration such as 30s, 5m or 1h, or never to keep the server running.',
  durationBounds: 'A duration between 1ms and 596h.',
  size: 'A size such as 512M or 1G.',
  gatewayMemory: `A number followed by M or G is expected, ${MIN_GATEWAY_MEMORY_MAX} at least.`,
  httpUrl: 'An http or https URL.',
  headerValue: 'A header takes no line break and no character outside Latin-1.',
  invalid: 'Invalid value.',
  text: 'A text is expected.',
  list: 'A list is expected.',
  yesNo: 'Yes or no is expected: true or false.',
  commandRequired: 'The command is required.',
  secretInCommand:
    'A Secret cannot go in the command or the arguments: pass it through an environment variable.',
  wholeReference:
    'The reference must be the whole value and name a valid Secret.',
  environmentReference:
    'Environment references are not supported: use `${secret:…}`.',
  dockerRelay: (option) =>
    `The docker run ${option} option breaks the stdio relay: the MCP server talks over the container's input and output. Remove ${option}.`,
  rangeOrTag: (written, version, fix) =>
    `${written}: only an exact version or latest is supported, and “${version}” is a range or a tag. Write ${fix}.`,
  inexactVersion: (written, fix) =>
    `${written}: only an exact version or latest is supported. Write ${fix}.`,
  emptyVariableName: 'a variable name is empty',
  duplicateVariable: 'duplicate variable',
  secretName: (name) => `“${name}” is not a valid Secret name`,
  fillForVault: 'fill in the value for the Vault',
  fillOrDelete: 'fill in the value, or delete the row',
  typeInClear: 'type the value in plain text',
  jsonNotObject: 'The JSON must be an object.',
  jsonWithEnv: '`env` is not written in the JSON: use the table of variables.',
  nameTakenInList: 'Another entry of the list has this name: change it.',
  nameTaken: 'This name already exists: change it.',
  names: {
    characters: {
      secret: 'Unaccented letters, digits, _ . / -',
      server: 'Lowercase a-z, digits, hyphens',
    },
    help: (characters, limit) => `${characters}, ${limit} characters at most.`,
    invisible: (code) => `Remove the invisible character ${code}.`,
    space: (characters) => `Remove the space. ${characters} only.`,
    refused: (character, characters) =>
      `Remove “${character}”. ${characters} only.`,
    tooLong: (limit) => `Shorten the name: ${limit} characters at most.`,
    start: 'Start with a letter or a digit.',
  },
  paste: {
    unreadable: (cause) => `Unreadable JSON: ${cause}`,
    notObject: 'The pasted text must be a JSON object.',
    empty: 'No entry in the pasted text.',
    entryNotObject: (name) => `The entry “${name}” is not an object.`,
    inEntry: (name, cause) => `Entry “${name}”: ${cause}`,
    stdioOnly: 'only servers launched by a command (stdio) are supported.',
    envShape:
      '`env` is not an object of texts or of objects of texts: fix it by hand in the file.',
    renamed: (written, name) =>
      `The name “${written}” does not follow the naming rule: “${name}” is suggested.`,
    argsVariable: (index) =>
      `args.${index} contains a variable \${…}: the Gateway replaces it from the server's env, not from its own.`,
  },
};

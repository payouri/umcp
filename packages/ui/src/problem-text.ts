import type { Problem, ProblemCode } from '@umcp/contracts';
import { describeFault, describeIssues } from './fault-text.ts';
import type { Texts } from './i18n/fr/index.ts';
import { describeCause } from './runtime-error-text.ts';
import { probeFailureIn, reasonText } from './server-detail-model.ts';

/** Who carries a Problem, as the operator reads it. */
export function carrierLabel(t: Texts, { carrier }: Problem): string {
  const texts = t.problems.carrier;
  switch (carrier.kind) {
    case 'config':
      return texts.config;
    case 'gateway':
      return texts.gateway;
    case 'entry':
      return carrier.name ?? texts.entry;
    case 'profile':
      return texts.profile(carrier.name ?? '');
    case 'secret':
      return texts.secret(carrier.name ?? '');
  }
}

/** The codes whose text does not depend on the message. */
const FIXED_TEXT: Partial<
  Record<
    ProblemCode,
    | 'launchedWithWrapper'
    | 'memoryMaxIgnored'
    | 'gatewayMemoryMaxIgnored'
    | 'secretTooShort'
  >
> = {
  launched_with_wrapper: 'launchedWithWrapper',
  memory_max_ignored: 'memoryMaxIgnored',
  gateway_memory_max_ignored: 'gatewayMemoryMaxIgnored',
  secret_too_short: 'secretTooShort',
};

/** The causes the Gateway names itself: any other is quoted as it is. */
function collectorCause(t: Texts, cause: string): string {
  const texts = t.problems.collectorCause;
  if (cause === 'connection refused') return texts.refused;
  if (cause === 'timeout') return texts.timeout;
  const status = /^HTTP (\d+)$/.exec(cause)?.[1];
  return status === undefined ? cause : texts.http(status);
}

/**
 * The Gateway writes `message` in English and sends no structured field, so
 * the names a text needs are read back from the message it builds.
 */
type Detail = readonly [RegExp, (t: Texts, match: string[]) => string];

const DETAILED: Partial<Record<ProblemCode, readonly Detail[]>> = {
  collector_unreachable: [
    [
      /^the collector at (.*) is unreachable: ([\s\S]*)$/,
      (t, [, endpoint = '', cause = '']) =>
        t.problems.collectorUnreachable(endpoint, collectorCause(t, cause)),
    ],
  ],
  payloads_logged: [
    [/ and sent to the collector,/, (t) => t.problems.payloadsExported],
    [/./, (t) => t.problems.payloadsLogged],
  ],
  docker_memory_replaced: [
    [
      /^(.*) is ignored: memoryMax (.*) is passed/,
      (t, [, written = '', max = '']) =>
        t.problems.dockerMemoryReplaced(written, max),
    ],
    [
      /^(.*) and (.*) are ignored: memoryMax (.*) is passed/,
      (t, [, first = '', second = '', max = '']) =>
        t.problems.dockerMemoriesReplaced(first, second, max),
    ],
  ],
  docker_name_replaced: [
    [
      /^--name (.*) is replaced by (.*), so that stopping/,
      (t, [, written = '', name = '']) =>
        t.problems.dockerNameReplaced(written, name),
    ],
  ],
  config_missing: [
    [
      /^the Secret or variable (.*) is absent or empty/,
      (t, [, names = '']) =>
        t.problems.configMissing(names, names.includes(',')),
    ],
  ],
  discovery_failed: [
    [
      /^Discovery failed, no tool exposed: ([\s\S]*)$/,
      (t, [, cause = '']) => {
        const twice = probeFailureIn(t, cause);
        return t.problems.discoveryFailed(
          twice === undefined ? describeCause(t, cause) : reasonText(twice),
        );
      },
    ],
    [/^the server exposes no tool$/, (t) => t.problems.noTool],
  ],
  unknown_key: [
    [
      /^unknown key (.*), ignored$/,
      (t, [, key = '']) => t.problems.unknownKey(key),
    ],
  ],
  default_profile_unknown: [
    [
      /^defaultProfile\.name (.*) is not a Profile/,
      (t, [, name = '']) => t.problems.defaultProfileUnknown(name),
    ],
  ],
  profile_unknown_entry: [
    [
      /^the Profile cites (.*), which is not an entry/,
      (t, [, names = '']) => t.problems.profileUnknownEntry(names),
    ],
  ],
  profile_unknown_tool: [
    [
      /^the Profile hides (.*), which no Snapshot knows/,
      (t, [, names = '']) => t.problems.profileUnknownTool(names),
    ],
  ],
  profile_unknown_selected_tool: [
    [
      /^the Profile selects (.*), which no Snapshot knows/,
      (t, [, names = '']) => t.problems.profileUnknownSelectedTool(names),
    ],
  ],
  profile_hide_and_only: [
    [
      /^the Profile hides and selects on (.*): the Selection applies/,
      (t, [, names = '']) => t.problems.profileHideAndOnly(names),
    ],
  ],
  instructions_truncated: [
    [
      /^the instructions pass (\d+) characters/,
      (t, [, limit = '']) => t.problems.instructionsTruncated(limit),
    ],
    [
      /^the instructions of the Profile pass (\d+) characters/,
      (t, [, limit = '']) => t.problems.profileInstructionsTruncated(limit),
    ],
  ],
  otel_secret_unusable: [
    [
      /^the Secret (.*) of settings\.otel\.headers is absent or empty/,
      (t, [, names = '']) =>
        t.problems.otelSecretMissing(names, names.includes(',')),
    ],
    [
      /^the Secret (.*) of settings\.otel\.headers holds/,
      (t, [, names = '']) =>
        t.problems.otelSecretUnusable(names, names.includes(',')),
    ],
  ],
  secret_plaintext: [
    [
      /^settings\.otel\.headers\.(\S+) looks like a secret/,
      (t, [, header = '']) => t.problems.otelHeaderPlaintext(header),
    ],
    [
      /^(.*?) looks? like a secret/,
      (t, [, names = '']) =>
        t.problems.secretPlaintext(names, names.includes(',')),
    ],
  ],
  gateway_memory_limit_failed: [
    [
      /^.*could not be written, so the ceiling stays at (\S+): ([\s\S]*)$/,
      (t, [, kept = '', cause = '']) =>
        t.problems.gatewayMemoryUnwritten(kept, cause),
    ],
    [
      /^.*could not be written, so a leak is not capped: ([\s\S]*)$/,
      (t, [, cause = '']) => t.problems.gatewayMemoryUncapped(cause),
    ],
  ],
  gateway_memory_max_too_low: [
    [
      /^settings\.gatewayMemoryMax (\S+) is under the (\S+) the Gateway uses: the ceiling stays at (\S+)$/,
      (t, [, asked = '', used = '', kept = '']) =>
        t.problems.gatewayMemoryTooLow(asked, used, kept),
    ],
    [
      /^settings\.gatewayMemoryMax (\S+) is under the (\S+) the Gateway uses/,
      (t, [, asked = '', used = '']) =>
        t.problems.gatewayMemoryTooLowNoCeiling(asked, used),
    ],
  ],
  secret_in_command_line: [
    [
      /^(.*?) holds? a Secret/,
      (t, [, names = '']) => t.problems.secretInCommandLine(names),
    ],
  ],
  name_collision: [
    [
      /^the exposed name (.*) is already taken/,
      (t, [, name = '']) => t.problems.nameCollision(name),
    ],
  ],
  name_too_long: [
    [
      /^the exposed name (.*) has (\d+) characters, over the limit of (\d+)/,
      (t, [, name = '', length = '', limit = '']) =>
        t.problems.nameTooLong(name, length, limit),
    ],
  ],
};

const issues = (t: Texts, reasons: string) =>
  describeIssues(t, reasons).join(' ');

/** The quotes that follow a lead, put in words where the Gateway wrote English. */
const QUOTED: Partial<
  Record<ProblemCode, (t: Texts, message: string) => string>
> = {
  config_unreadable: (t, message) => {
    if (message === 'the root must be an object') {
      return t.problems.rootNotObject;
    }
    if (message === 'mcpServers must be an object') {
      return t.problems.serversNotObject;
    }
    const reserved =
      /^a Profile cannot be named (.*): the name is reserved$/.exec(
        message,
      )?.[1];
    if (reserved !== undefined) return t.problems.profileReserved(reserved);
    // The parser names a syntax error by a code, such as `ColonExpected`.
    return /^[A-Za-z]+$/.test(message)
      ? t.problems.configSyntax(message)
      : message;
  },
  entry_invalid: issues,
  entry_failed: describeCause,
  setting_discarded: (t, message) => {
    if (message === 'settings must be an object: the defaults apply') {
      return t.problems.settingsNotObject;
    }
    const [, field, reasons] =
      /^settings\.([^:]+): ([\s\S]*); the default applies$/.exec(message) ?? [];
    if (field === undefined || reasons === undefined) return message;
    // `otel` is an object: its reasons each start with their own field.
    const faults =
      field === 'otel'
        ? issues(t, reasons)
        : reasons
            .split('; ')
            .map((reason) => describeFault(t, field, reason))
            .join(' ');
    return t.problems.settingDiscarded(field, faults);
  },
  profile_discarded: (t, message) => {
    if (message === 'profiles must be an object: no Profile applies') {
      return t.problems.profilesNotObject;
    }
    if (message.startsWith('the Profile name must match ')) {
      return t.faults.name;
    }
    if (message.startsWith('a Profile must be a list')) {
      return t.problems.profileShape;
    }
    return message;
  },
  default_versions_discarded: (t, message) => {
    if (message === 'defaultVersions must be an object: no line applies') {
      return t.problems.defaultVersionsNotObject;
    }
    const registry =
      /^defaultVersions\.(\S+) must be an object; the registry is dropped$/.exec(
        message,
      )?.[1];
    if (registry !== undefined) return t.problems.registryDropped(registry);
    const line =
      /^(defaultVersions\.[\s\S]+) must be an exact version; the line is dropped$/.exec(
        message,
      )?.[1];
    return line === undefined ? message : t.faults.at(line, t.faults.version);
  },
  default_profile_discarded: (t, message) => {
    const reasons = /^defaultProfile: ([\s\S]*); treated as absent$/.exec(
      message,
    )?.[1];
    return reasons === undefined ? message : issues(t, reasons);
  },
};

/** Every Problem reads in words, with the names and the quote the Gateway gave. */
export function problemText(
  t: Texts,
  { code, message, line, column }: Problem,
): string {
  const fixed = FIXED_TEXT[code];
  if (fixed !== undefined) return t.problems[fixed];
  for (const [pattern, text] of DETAILED[code] ?? []) {
    const match = pattern.exec(message);
    if (match !== null) return text(t, [...match]);
  }
  // The codes whose message quotes the Config or the server.
  const leads: Partial<Record<ProblemCode, string>> = t.problems.lead;
  const lead = leads[code];
  if (lead === undefined) return message;
  // The two attempts say it all: the count of crashes around them is left out.
  const twice =
    code === 'entry_failed' ? probeFailureIn(t, message) : undefined;
  if (twice !== undefined) return t.problems.quoted(lead, reasonText(twice));
  const placed =
    line !== undefined && column !== undefined
      ? t.problems.place(lead, line, column)
      : lead;
  return t.problems.quoted(placed, QUOTED[code]?.(t, message) ?? message);
}

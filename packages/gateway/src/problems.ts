import {
  MIN_RELIABLE_SECRET_LENGTH,
  type Problem,
  type ServerState,
} from '@umcp/contracts';
import type { ConfigStatus } from './config/load.ts';
import type { ParsedConfig } from './config/parse.ts';
import { dockerOverrides, planLaunch } from './launch/plan.ts';
import type { ToolIssue } from './mcp/relay.ts';
import type { CeilingStatus } from './memory-ceiling.ts';
import type { Outage } from './otel/collector-outage.ts';
import { plaintextHeaders } from './otel/headers.ts';
import { plaintextSecrets } from './secrets/env.ts';
import { secretVariablesInCommandLine } from './servers/launch.ts';

/** What the Gateway knows of a server it tried to launch. */
export interface ServerRuntime {
  state: ServerState;
  /** The tools of the Snapshot, when known. */
  tools?: number;
  /** Why the server is `failed`. */
  reason?: string;
  /** The cause of the last failed Discovery, until a start succeeds. */
  discoveryError?: string;
  /** The Secrets a `config_missing` server lacks. */
  missing?: readonly string[];
}

export interface ProblemInput {
  status: ConfigStatus;
  config: ParsedConfig;
  runtime: ReadonlyMap<string, ServerRuntime>;
  toolIssues: readonly ToolIssue[];
  /** The Problems of the Profiles (`profileProblems`). */
  profileProblems: readonly Problem[];
  /**
   * Whether `memoryMax` can be applied. Until the supervisor puts each server
   * in its own cgroup, only the process-group mode exists.
   */
  memoryMaxApplied: boolean;
  shortSecrets: readonly string[];
  payloadsLogged: boolean;
  /** Whether the log lines also go to a collector (`settings.otel`). */
  logsExported: boolean;
  /** The Secrets that keep the headers of the collector from being built. */
  otelSecrets: { missing: readonly string[]; unusable: readonly string[] };
  /** Set while the collector does not take the lines or the spans. */
  collectorOutage?: Outage;
  /** What became of the ceiling of the Gateway's own leaf. */
  memoryCeiling?: CeilingStatus;
}

/** The Problems of `settings.gatewayMemoryMax` and of the write it leads to. */
function gatewayMemoryProblems(input: ProblemInput): Problem[] {
  const warning = (code: Problem['code'], message: string): Problem => ({
    code,
    severity: 'warning',
    carrier: { kind: 'gateway' },
    message,
  });
  const problems: Problem[] = [];
  const { error, tooLow, inForce } = input.memoryCeiling ?? {};
  const kept =
    inForce === undefined ? undefined : `the ceiling stays at ${inForce}`;
  if (error !== undefined) {
    problems.push(
      warning(
        'gateway_memory_limit_failed',
        `the memory.max of the gateway cgroup could not be written, so ${kept ?? 'a leak is not capped'}: ${error}`,
      ),
    );
  }
  if (tooLow !== undefined) {
    problems.push(
      warning(
        'gateway_memory_max_too_low',
        `settings.gatewayMemoryMax ${tooLow.asked} is under the ${tooLow.used} the Gateway uses: ${kept ?? 'no ceiling is written'}`,
      ),
    );
  }
  // `memory.max` needs a cgroup of its own, like the `memoryMax` of an entry.
  if (!input.memoryMaxApplied && input.config.gatewayMemoryMax !== undefined) {
    problems.push(
      warning(
        'gateway_memory_max_ignored',
        'settings.gatewayMemoryMax is ignored in process-group mode',
      ),
    );
  }
  return problems;
}

function otelProblems(input: ProblemInput): Problem[] {
  const { config, otelSecrets, collectorOutage } = input;
  const problems: Problem[] = [];
  const suspended = (message: string) =>
    problems.push({
      code: 'otel_secret_unusable',
      severity: 'error',
      carrier: { kind: 'gateway' },
      message: `${message}: nothing is sent to the collector`,
    });
  if (otelSecrets.missing.length > 0) {
    suspended(
      `the Secret ${otelSecrets.missing.join(', ')} of settings.otel.headers is absent or empty`,
    );
  }
  if (otelSecrets.unusable.length > 0) {
    suspended(
      `the Secret ${otelSecrets.unusable.join(', ')} of settings.otel.headers holds a line break or a character outside Latin-1`,
    );
  }
  for (const { header } of plaintextHeaders(config.settings.otel?.headers)) {
    problems.push({
      code: 'secret_plaintext',
      severity: 'warning',
      carrier: { kind: 'config' },
      message: `settings.otel.headers.${header} looks like a secret written in plain text: move it to the Vault`,
    });
  }
  if (collectorOutage !== undefined) {
    const { endpoint, cause } = collectorOutage;
    problems.push({
      code: 'collector_unreachable',
      severity: 'warning',
      carrier: { kind: 'gateway' },
      message: `the collector at ${endpoint} is unreachable: ${cause}`,
    });
  }
  return problems;
}

/**
 * The Problems, deduced from the current state: nothing is stored, so one
 * lasts exactly as long as its cause (spec section 11.1).
 */
export function collectProblems(input: ProblemInput): Problem[] {
  const problems: Problem[] = [];
  if (input.status.state === 'error') {
    problems.push({
      code: 'config_unreadable',
      severity: 'error',
      carrier: { kind: 'config' },
      message: input.status.error.message,
      line: input.status.error.line,
      column: input.status.error.column,
    });
  }
  problems.push(...input.config.problems);

  for (const spec of input.config.servers) {
    const carrier = { kind: 'entry', name: spec.name } as const;
    const runtime = input.runtime.get(spec.name);
    if (runtime?.state === 'config_missing') {
      problems.push({
        code: 'config_missing',
        severity: 'error',
        carrier,
        message: `the Secret or variable ${(runtime.missing ?? []).join(', ')} is absent or empty: the server is not launched`,
      });
    } else if (runtime?.state === 'failed') {
      problems.push({
        code: 'entry_failed',
        severity: 'error',
        carrier,
        message: runtime.reason ?? 'the server is in failure',
      });
    } else if (runtime?.discoveryError !== undefined) {
      problems.push({
        code: 'discovery_failed',
        severity: 'error',
        carrier,
        message: `Discovery failed, no tool exposed: ${runtime.discoveryError}`,
      });
    } else if (runtime?.state === 'running' && runtime.tools === 0) {
      problems.push({
        code: 'discovery_failed',
        severity: 'error',
        carrier,
        message: 'the server exposes no tool',
      });
    }
    const plaintext = plaintextSecrets(spec.name, spec.env);
    if (plaintext.length > 0) {
      const variables = [...new Set(plaintext.map((item) => item.variable))];
      problems.push({
        code: 'secret_plaintext',
        severity: 'warning',
        carrier,
        message: `${variables.join(', ')} look${variables.length === 1 ? 's' : ''} like a secret written in plain text: move ${variables.length === 1 ? 'it' : 'them'} to the Vault`,
      });
    }
    const inCommandLine = secretVariablesInCommandLine(spec);
    if (inCommandLine.length > 0) {
      problems.push({
        code: 'secret_in_command_line',
        severity: 'warning',
        carrier,
        message: `${inCommandLine.join(', ')} hold${inCommandLine.length === 1 ? 's' : ''} a Secret that command or args expand: the value shows in ps and /proc/<pid>/cmdline`,
      });
    }
    const plan = planLaunch(spec.command, spec.args);
    if (plan.kind === 'docker') {
      for (const override of dockerOverrides(plan, spec.name, spec.memoryMax)) {
        problems.push({
          code: override.code,
          severity: 'warning',
          carrier,
          message: override.message,
        });
      }
    }
    if (plan.kind === 'wrapper') {
      const python = spec.command !== 'npx';
      problems.push({
        code: 'launched_with_wrapper',
        severity: 'warning',
        carrier,
        message: python
          ? `${spec.command} is launched as written, wrapper included, because its options are not recognised (only --from and --with are)`
          : 'npx is launched as written, wrapper included, because its options are not recognised (only -y and -p are): the wrapper holds about 75 MiB more',
      });
    }
    // dockerd applies `-m` whatever the isolation mode: a docker entry is no concern of it.
    if (
      spec.memoryMax !== undefined &&
      !input.memoryMaxApplied &&
      plan.kind !== 'docker'
    ) {
      problems.push({
        code: 'memory_max_ignored',
        severity: 'warning',
        carrier,
        message: 'memoryMax is ignored in process-group mode',
      });
    }
  }

  problems.push(...input.profileProblems);

  for (const name of input.shortSecrets) {
    problems.push({
      code: 'secret_too_short',
      severity: 'warning',
      carrier: { kind: 'secret', name },
      message: `the Secret ${name} has fewer than ${MIN_RELIABLE_SECRET_LENGTH} characters: it is masked, but a short value can show up in a log by chance, so the masking cannot be trusted`,
    });
  }
  if (input.payloadsLogged) {
    problems.push({
      code: 'payloads_logged',
      severity: 'warning',
      carrier: { kind: 'gateway' },
      message: `the arguments and results of every tool call are written to the log (--log-payloads)${input.logsExported ? ' and sent to the collector' : ''}, masked and cut to 4 KiB`,
    });
  }

  problems.push(...otelProblems(input));
  problems.push(...gatewayMemoryProblems(input));

  for (const issue of input.toolIssues) {
    problems.push({
      code: issue.kind === 'collision' ? 'name_collision' : 'name_too_long',
      severity: 'warning',
      carrier: { kind: 'entry', name: issue.server },
      message:
        issue.kind === 'collision'
          ? `the exposed name ${issue.name} is already taken: the tool is not exposed`
          : `the exposed name ${issue.name} has ${issue.length} characters, over the limit of ${issue.limit}`,
    });
  }
  return problems;
}

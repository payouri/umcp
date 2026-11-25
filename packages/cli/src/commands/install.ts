import { randomBytes } from 'node:crypto';
import { access, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname } from 'node:path';
import {
  configPath,
  ensureConfigFile,
  ensureToken,
  VaultUnreadableError,
  vaultPath,
} from '@umcp/gateway';
import { createBunPlatform, type Platform } from '@umcp/platform';
import { selfLauncher } from '../self.ts';
import { CommandError, parseCommandArgs, UsageError } from '../usage.ts';
import { copyFileAtomic, writeFileAtomic } from './install/files.ts';
import {
  installPaths,
  TOKEN_NAME,
  TOKEN_VARIABLE,
  UNIT_NAME,
} from './install/paths.ts';
import {
  writeTokenToEnvironmentFile,
  writeTokenToSettings,
} from './install/token-target.ts';
import unit from './install/umcp.service' with { type: 'text' };
import { DEFAULT_PORT } from './serve.ts';

export type TokenTarget = 'settings' | 'environment.d' | 'stdout';

const tokenTargets: readonly TokenTarget[] = [
  'settings',
  'environment.d',
  'stdout',
];

export interface InstallOptions {
  atBoot: boolean;
  tokenTo: TokenTarget;
  noClaude: boolean;
}

export function parseInstallArgs(args: string[]): InstallOptions {
  const { values, positionals } = parseCommandArgs(
    {
      options: {
        'at-boot': { type: 'boolean' },
        'token-to': { type: 'string' },
        'no-claude': { type: 'boolean' },
      },
    },
    args,
  );
  if (positionals.length > 0) {
    throw new UsageError(`install takes no argument, got "${positionals[0]}"`);
  }
  const tokenTo = values['token-to'] ?? 'settings';
  const target = tokenTargets.find((candidate) => candidate === tokenTo);
  if (target === undefined) {
    throw new UsageError(
      `--token-to must be one of ${tokenTargets.join(', ')}`,
    );
  }
  return {
    atBoot: values['at-boot'] ?? false,
    tokenTo: target,
    noClaude: values['no-claude'] ?? false,
  };
}

export interface InstallDeps {
  platform?: Platform;
  env?: Readonly<Record<string, string | undefined>>;
  home?: string;
  /** The binary to install. Defaults to the running one, which must be compiled. */
  binary?: string;
  /** Defaults to stdout. */
  print?: (text: string) => void;
}

const MCP_ENTRY = 'umcp';
const MCP_URL = `http://127.0.0.1:${DEFAULT_PORT}/mcp`;
// Single quotes in the printed command keep the shell from expanding the variable.
const MCP_HEADER = `Authorization: Bearer \${${TOKEN_VARIABLE}}`;

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

function runningBinary(): string {
  if (selfLauncher().args.length > 0) {
    throw new CommandError(
      'install copies the compiled binary: run `bun run build`, then dist/umcp install',
    );
  }
  return process.execPath;
}

/** Steps 3 and 4 need the master key outside the service: it is unsealed here. */
async function ensureMasterKey(
  platform: Platform,
  sealedKey: string,
  print: (text: string) => void,
): Promise<Uint8Array> {
  if (!(await exists(sealedKey))) {
    await mkdir(dirname(sealedKey), { recursive: true, mode: 0o700 });
    await platform.sealMasterKey(new Uint8Array(randomBytes(32)), sealedKey);
    print(`Master key sealed in ${sealedKey}\n`);
  }
  return platform.unsealMasterKey(sealedKey);
}

async function placeToken(
  options: InstallOptions,
  paths: ReturnType<typeof installPaths>,
  value: string,
  print: (text: string) => void,
): Promise<void> {
  print(`Jeton ${TOKEN_NAME}, shown once: ${value}\n`);
  if (options.tokenTo === 'settings') {
    await writeTokenToSettings(paths.claudeSettings, value);
    print(`Written as env.${TOKEN_VARIABLE} in ${paths.claudeSettings}\n`);
  } else if (options.tokenTo === 'environment.d') {
    await writeTokenToEnvironmentFile(paths.environmentFile, value);
    print(`Written in ${paths.environmentFile}: log out and in to load it\n`);
  }
}

async function addClaudeEntry(
  platform: Platform,
  print: (text: string) => void,
): Promise<void> {
  const entry = { name: MCP_ENTRY, url: MCP_URL, header: MCP_HEADER };
  const command = `claude mcp add --transport http --scope user ${entry.name} ${entry.url} \\\n  --header '${entry.header}'`;
  if (!(await platform.claude.available())) {
    print(`claude is not in the PATH. Run this when it is:\n${command}\n`);
    return;
  }
  if (await platform.claude.hasMcpEntry(entry.name)) {
    print(`claude already has an entry named ${entry.name}, left as it is\n`);
    return;
  }
  await platform.claude.addHttpMcpEntry(entry);
  print(`Added the ${entry.name} entry to claude\n`);
}

/** Installs or updates the service. Returns the exit code. */
export async function install(
  args: string[],
  deps: InstallDeps = {},
): Promise<number> {
  const options = parseInstallArgs(args);
  const env = deps.env ?? process.env;
  const home = deps.home ?? homedir();
  const platform = deps.platform ?? createBunPlatform({ env });
  const print = deps.print ?? ((text) => void process.stdout.write(text));
  const binary = deps.binary ?? runningBinary();
  const paths = installPaths(home);

  await copyFileAtomic(binary, paths.binary);
  await writeFileAtomic(paths.unit, unit, 0o644);

  const key = await ensureMasterKey(platform, paths.sealedKey, print);
  let created: Awaited<ReturnType<typeof ensureToken>>;
  try {
    created = await ensureToken({
      vaultPath: vaultPath(env, home),
      key,
      name: TOKEN_NAME,
    });
  } catch (error) {
    if (error instanceof VaultUnreadableError) {
      throw new CommandError(
        `${error.message}: the sealed key in ${paths.sealedKey} does not match the Vault`,
      );
    }
    throw error;
  }
  if (created !== undefined)
    await placeToken(options, paths, created.value, print);

  await ensureConfigFile(configPath(env, home));

  if (!options.noClaude) await addClaudeEntry(platform, print);

  await platform.systemd.daemonReload();
  if (await platform.systemd.isActive(UNIT_NAME)) {
    await platform.systemd.restart(UNIT_NAME);
  } else {
    await platform.systemd.enableNow(UNIT_NAME);
  }
  if (options.atBoot) await platform.systemd.enableLinger();
  print(`Installed ${paths.binary}, service ${UNIT_NAME} is running\n`);
  return 0;
}

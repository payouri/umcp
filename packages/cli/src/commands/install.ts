import { homedir } from 'node:os';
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
import { copyFileAtomic } from './install/files.ts';
import { installPaths, TOKEN_NAME, TOKEN_VARIABLE } from './install/paths.ts';
import { serviceManager } from './install/service-manager.ts';
import {
  writeTokenToEnvironmentFile,
  writeTokenToSettings,
} from './install/token-target.ts';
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

function runningBinary(): string {
  if (selfLauncher().args.length > 0) {
    throw new CommandError(
      'install copies the compiled binary: run `bun run build`, then dist/umcp install',
    );
  }
  return process.execPath;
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
  const service = serviceManager(platform, paths);
  if (!service.readsEnvironmentD && options.tokenTo === 'environment.d') {
    throw new UsageError(
      '--token-to environment.d does not exist on macOS: use settings or stdout',
    );
  }

  await service.assertSupported();
  await copyFileAtomic(binary, paths.binary);
  await service.write();

  const key = await service.masterKey(print);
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

  const running = await service.start(options.atBoot, print);
  print(`Installed ${paths.binary}, ${running} is running\n`);
  return 0;
}

import { homedir } from 'node:os';
import { ensureToken, VaultUnreadableError, vaultPath } from '@umcp/gateway';
import { createBunPlatform, type Platform } from '@umcp/platform';
import { CommandError, parseCommandArgs, UsageError } from '../usage.ts';

export interface TokenOptions {
  name: string;
}

export function parseTokenArgs(args: string[]): TokenOptions {
  const { positionals } = parseCommandArgs({ options: {} }, args);
  const [name, ...rest] = positionals;
  if (name === undefined || name === '' || rest.length > 0) {
    throw new UsageError('token takes exactly one argument: <name>');
  }
  return { name };
}

export interface TokenDeps {
  platform?: Platform;
  env?: Readonly<Record<string, string | undefined>>;
  home?: string;
  /** Defaults to stdout. */
  print?: (text: string) => void;
}

/**
 * Makes a Jeton in the Vault, offline, with the key the Gateway reads
 * (`UMCP_MASTER_KEY_FILE` in a container). The first Jeton of a Gateway that
 * `umcp install` did not set up comes from here. Returns the exit code.
 */
export async function token(
  args: string[],
  deps: TokenDeps = {},
): Promise<number> {
  const { name } = parseTokenArgs(args);
  const env = deps.env ?? process.env;
  const platform = deps.platform ?? createBunPlatform({ env });
  const print = deps.print ?? ((text) => void process.stdout.write(text));
  const key = await platform.masterKey();
  let created: Awaited<ReturnType<typeof ensureToken>>;
  try {
    created = await ensureToken({
      vaultPath: vaultPath(env, deps.home ?? homedir()),
      key,
      name,
    });
  } catch (error) {
    if (error instanceof VaultUnreadableError) {
      throw new CommandError(
        `${error.message}: the master key does not match the Vault`,
      );
    }
    throw error;
  }
  if (created === undefined) {
    throw new CommandError(
      `the Vault already holds a Jeton named "${name}": revoke it in the UI, or pick another name`,
    );
  }
  print(`Jeton ${name}, shown once: ${created.value}\n`);
  return 0;
}

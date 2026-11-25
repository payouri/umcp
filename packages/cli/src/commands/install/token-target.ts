import { readFile } from 'node:fs/promises';
import { type ClaudeSettings, ClaudeSettingsSchema } from '@umcp/contracts';
import { CommandError } from '../../usage.ts';
import { writeFileAtomic } from './files.ts';
import { TOKEN_VARIABLE } from './paths.ts';

/**
 * Sets `env.UMCP_TOKEN` in the Claude Code settings and keeps every other key.
 * A file that is not a JSON object is left alone: it is the user's.
 */
export async function writeTokenToSettings(
  path: string,
  token: string,
): Promise<void> {
  let settings: ClaudeSettings = {};
  let text: string | undefined;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  if (text !== undefined) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new CommandError(`${path} is not valid JSON, not touching it`);
    }
    const result = ClaudeSettingsSchema.safeParse(parsed);
    if (!result.success) {
      throw new CommandError(
        `${path} is not a settings object with an object "env", not touching it`,
      );
    }
    settings = result.data;
  }
  const next = {
    ...settings,
    env: { ...settings.env, [TOKEN_VARIABLE]: token },
  };
  await writeFileAtomic(path, `${JSON.stringify(next, null, 2)}\n`, 0o600);
}

/** The variable for the whole graphical session, owner-readable only. */
export function writeTokenToEnvironmentFile(
  path: string,
  token: string,
): Promise<void> {
  return writeFileAtomic(path, `${TOKEN_VARIABLE}=${token}\n`, 0o600);
}

import { rename, rm, writeFile } from 'node:fs/promises';

/** Written aside then renamed: a crash never leaves half a Config (spec section 6.7). */
export async function writeConfigFile(
  path: string,
  text: string,
): Promise<void> {
  const temporary = `${path}.tmp`;
  try {
    await writeFile(temporary, text, { mode: 0o600 });
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

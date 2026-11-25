import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Snapshot, SnapshotSchema } from '@umcp/contracts';

export interface SnapshotStore {
  /**
   * The Snapshot of an entry, or `undefined` when there is none the Gateway
   * can use: no file, a damaged one, or one written in another format.
   */
  read(server: string): Promise<Snapshot | undefined>;
  /** When the file of an entry was last written, in milliseconds. */
  modifiedAt?(server: string): Promise<number | undefined>;
  write(server: string, snapshot: Snapshot): Promise<void>;
  /** Forgets the Snapshot of an entry that was removed or changed. */
  remove(server: string): Promise<void>;
}

/** One JSON file per entry under `dir`. */
export function createSnapshotStore(dir: string): SnapshotStore {
  const file = (server: string) => join(dir, `${server}.json`);
  return {
    async read(server) {
      let text: string;
      try {
        text = await readFile(file(server), 'utf8');
      } catch {
        return undefined;
      }
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        return undefined;
      }
      // A format change fails the schema: the server is discovered again.
      const parsed = SnapshotSchema.safeParse(raw);
      return parsed.success ? parsed.data : undefined;
    },
    async modifiedAt(server) {
      try {
        return (await stat(file(server))).mtimeMs;
      } catch {
        return undefined;
      }
    },
    async write(server, snapshot) {
      await mkdir(dir, { recursive: true });
      // Written aside then renamed: a crash never leaves half a file.
      const temporary = `${file(server)}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify(snapshot), { mode: 0o600 });
        await rename(temporary, file(server));
      } catch (error) {
        await rm(temporary, { force: true });
        throw error;
      }
    },
    async remove(server) {
      await rm(file(server), { force: true });
    },
  };
}

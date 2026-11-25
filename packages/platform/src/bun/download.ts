import { createHash } from 'node:crypto';
import { open, rm } from 'node:fs/promises';
import type { DownloadOptions } from '../platform.ts';

/**
 * Streams `url` to `destination`, hashing as it goes. A file whose SHA-256
 * differs from `sha256` is deleted before the rejection.
 */
export async function download(options: DownloadOptions): Promise<void> {
  const response = await fetch(options.url);
  if (!response.ok || response.body === null) {
    throw new Error(`GET ${options.url} answered ${response.status}`);
  }
  const hash = createHash('sha256');
  const file = await open(options.destination, 'w');
  try {
    for await (const chunk of response.body) {
      hash.update(chunk);
      await file.write(chunk);
    }
  } catch (error) {
    await file.close();
    await rm(options.destination, { force: true });
    throw error;
  }
  await file.close();
  const actual = hash.digest('hex');
  if (actual !== options.sha256.toLowerCase()) {
    await rm(options.destination, { force: true });
    throw new Error(
      `SHA-256 of ${options.url} is ${actual}, expected ${options.sha256}`,
    );
  }
}

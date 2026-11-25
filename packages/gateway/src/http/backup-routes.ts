import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  exportBackupRoute,
  inspectBackupRoute,
  restoreBackupRoute,
} from '@umcp/contracts';
import { type BackupAdmin, BackupUnreadableError } from '../backup/backup.ts';
import { VaultUnavailableError } from '../secrets/admin.ts';
import type { GuardEnv } from './guard.ts';

/** The Secrets backup routes of the admin API (spec section 10.6). */
export function mountBackupRoutes(
  app: OpenAPIHono<GuardEnv>,
  admin: BackupAdmin,
): void {
  const fromBase64 = (text: string) =>
    new Uint8Array(Buffer.from(text, 'base64'));

  app.openapi(exportBackupRoute, async (c) => {
    const { passphrase } = c.req.valid('json');
    try {
      const { file, filename } = await admin.export(passphrase);
      return c.body(new Uint8Array(file), 200, {
        'content-type': 'application/octet-stream',
        'content-disposition': `attachment; filename="${filename}"`,
      });
    } catch (error) {
      if (error instanceof VaultUnavailableError) {
        return c.json({ error: error.message }, 503);
      }
      throw error;
    }
  });

  app.openapi(inspectBackupRoute, async (c) => {
    const { file, passphrase } = c.req.valid('json');
    try {
      return c.json(await admin.inspect(fromBase64(file), passphrase), 200);
    } catch (error) {
      if (error instanceof VaultUnavailableError) {
        return c.json({ error: error.message }, 503);
      }
      if (error instanceof BackupUnreadableError) {
        return c.json({ error: error.message }, 422);
      }
      throw error;
    }
  });

  app.openapi(restoreBackupRoute, async (c) => {
    const { file, passphrase, choices } = c.req.valid('json');
    try {
      return c.json(
        await admin.restore(fromBase64(file), passphrase, choices),
        200,
      );
    } catch (error) {
      if (error instanceof VaultUnavailableError) {
        return c.json({ error: error.message }, 503);
      }
      if (error instanceof BackupUnreadableError) {
        return c.json({ error: error.message }, 422);
      }
      throw error;
    }
  });
}

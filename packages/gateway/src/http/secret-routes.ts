import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  deleteSecretRoute,
  importPlaintextRoute,
  listSecretsRoute,
  putSecretRoute,
} from '@umcp/contracts';
import { ConfigFileError } from '../config/file.ts';
import {
  ConfigBlockedError,
  type SecretsAdmin,
  VaultUnavailableError,
} from '../secrets/admin.ts';
import type { GuardEnv } from './guard.ts';

/** The Vault routes of the admin API (spec section 11.2). Values only go in. */
export function mountSecretRoutes(
  app: OpenAPIHono<GuardEnv>,
  admin: SecretsAdmin,
): void {
  const message = (error: unknown) =>
    error instanceof Error ? error.message : String(error);

  app.openapi(listSecretsRoute, (c) => {
    try {
      return c.json({ secrets: admin.list() }, 200);
    } catch (error) {
      if (error instanceof VaultUnavailableError) {
        return c.json({ error: error.message }, 503);
      }
      throw error;
    }
  });

  app.openapi(putSecretRoute, async (c) => {
    const { name } = c.req.valid('param');
    const { value } = c.req.valid('json');
    try {
      return c.json(await admin.put(name, value), 200);
    } catch (error) {
      if (error instanceof VaultUnavailableError) {
        return c.json({ error: error.message }, 503);
      }
      throw error;
    }
  });

  app.openapi(deleteSecretRoute, async (c) => {
    const { name } = c.req.valid('param');
    try {
      if (!(await admin.delete(name))) {
        return c.json({ error: `No Secret named ${name}` }, 404);
      }
      return c.body(null, 204);
    } catch (error) {
      if (error instanceof VaultUnavailableError) {
        return c.json({ error: error.message }, 503);
      }
      throw error;
    }
  });

  app.openapi(importPlaintextRoute, async (c) => {
    try {
      return c.json(await admin.importPlaintext(), 200);
    } catch (error) {
      if (error instanceof VaultUnavailableError) {
        return c.json({ error: error.message }, 503);
      }
      if (
        error instanceof ConfigBlockedError ||
        error instanceof ConfigFileError
      ) {
        return c.json({ error: message(error) }, 409);
      }
      throw error;
    }
  });
}

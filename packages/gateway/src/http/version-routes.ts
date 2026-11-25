import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  acceptVersionRoute,
  checkVersionsRoute,
  type Update,
} from '@umcp/contracts';
import {
  ConfigFileError,
  EntryNotFoundError,
  InvalidEntryError,
} from '../config/entries.ts';
import type { VersionsAdmin } from '../config/versions.ts';
import type { GuardEnv } from './guard.ts';

/** What the version routes need of the Gateway. */
export interface VersionsControl {
  admin: VersionsAdmin;
  /** Asks the registries now, and gives every update on offer. */
  check(): Promise<Update[]>;
}

/** The Version par défaut routes of the admin API (spec sections 8.2 and 11.2). */
export function mountVersionRoutes(
  app: OpenAPIHono<GuardEnv>,
  versions: VersionsControl,
): void {
  app.openapi(checkVersionsRoute, async (c) =>
    c.json({ updates: await versions.check() }, 200),
  );

  app.openapi(acceptVersionRoute, async (c) => {
    const { registry, package: name } = c.req.valid('param');
    const { version } = c.req.valid('json');
    try {
      return c.json(await versions.admin.accept(registry, name, version), 200);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof InvalidEntryError) {
        return c.json({ error: message, errors: error.errors }, 422);
      }
      if (error instanceof EntryNotFoundError) {
        return c.json({ error: message }, 404);
      }
      if (error instanceof ConfigFileError) {
        return c.json({ error: message }, 409);
      }
      throw error;
    }
  });
}

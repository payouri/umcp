import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  createServerRoute,
  deleteServerRoute,
  getServerRoute,
  patchServerRoute,
  putServerRoute,
} from '@umcp/contracts';
import type { EntriesAdmin } from '../config/entries.ts';
import type { GuardEnv } from './guard.ts';
import { attempt } from './refusal.ts';

/** The entry routes of the admin API (spec section 11.2). */
export function mountServerRoutes(
  app: OpenAPIHono<GuardEnv>,
  admin: EntriesAdmin,
): void {
  const tag = (etag: string) => ({ ETag: `"${etag}"` });

  const written = (entry: object, etag: string, status: 200 | 201) =>
    Response.json(entry, { status, headers: tag(etag) });

  app.openapi(createServerRoute, (c) =>
    attempt(async () => {
      const { name, entry } = c.req.valid('json');
      const stored = await admin.add(name, entry);
      return written(stored.entry, stored.etag, 201);
    }),
  );

  app.openapi(getServerRoute, (c) =>
    attempt(async () => {
      const stored = await admin.get(c.req.valid('param').name);
      return written(stored.entry, stored.etag, 200);
    }),
  );

  app.openapi(putServerRoute, (c) =>
    attempt(async () => {
      const stored = await admin.replace(
        c.req.valid('param').name,
        c.req.valid('json'),
        c.req.valid('header')['if-match'],
      );
      return written(stored.entry, stored.etag, 200);
    }),
  );

  app.openapi(patchServerRoute, (c) =>
    attempt(async () => {
      const stored = await admin.setDisabled(
        c.req.valid('param').name,
        c.req.valid('json').disabled,
        c.req.valid('header')['if-match'],
      );
      return written(stored.entry, stored.etag, 200);
    }),
  );

  app.openapi(deleteServerRoute, (c) =>
    attempt(async () => {
      await admin.remove(
        c.req.valid('param').name,
        c.req.valid('header')['if-match'],
      );
      return new Response(null, { status: 204 });
    }),
  );
}

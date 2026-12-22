import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  createProfileRoute,
  deleteProfileRoute,
  getProfileRoute,
  getSettingsRoute,
  listProfilesRoute,
  patchSettingsRoute,
  putDefaultProfileRoute,
  putProfileRoute,
} from '@umcp/contracts';
import type { ProfilesAdmin, StoredProfile } from '../config/profiles.ts';
import type { GuardEnv } from './guard.ts';
import { attempt } from './refusal.ts';

/** The Profile, default Profile and settings routes of the admin API (spec section 11.2). */
export function mountProfileRoutes(
  app: OpenAPIHono<GuardEnv>,
  admin: ProfilesAdmin,
): void {
  const written = (profile: StoredProfile, status: 200 | 201) =>
    Response.json(
      {
        servers: profile.servers,
        hide: profile.hide,
        only: profile.only,
        ...(profile.instructions !== undefined && {
          instructions: profile.instructions,
        }),
      },
      { status, headers: { ETag: `"${profile.etag}"` } },
    );

  app.openapi(listProfilesRoute, () =>
    attempt(async () => Response.json({ profiles: await admin.list() })),
  );

  app.openapi(createProfileRoute, (c) =>
    attempt(async () => {
      const { name, servers } = c.req.valid('json');
      return written(await admin.add(name, servers), 201);
    }),
  );

  app.openapi(getProfileRoute, (c) =>
    attempt(async () =>
      written(await admin.get(c.req.valid('param').name), 200),
    ),
  );

  app.openapi(putProfileRoute, (c) =>
    attempt(async () =>
      written(
        await admin.replace(
          c.req.valid('param').name,
          c.req.valid('json'),
          c.req.valid('header')['if-match'],
        ),
        200,
      ),
    ),
  );

  app.openapi(deleteProfileRoute, (c) =>
    attempt(async () => {
      await admin.remove(
        c.req.valid('param').name,
        c.req.valid('header')['if-match'],
      );
      return new Response(null, { status: 204 });
    }),
  );

  app.openapi(putDefaultProfileRoute, (c) =>
    attempt(async () =>
      Response.json(await admin.setDefault(c.req.valid('json'))),
    ),
  );

  app.openapi(getSettingsRoute, () =>
    attempt(async () => Response.json(await admin.getSettings())),
  );

  app.openapi(patchSettingsRoute, (c) =>
    attempt(async () =>
      Response.json(await admin.patchSettings(c.req.valid('json'))),
    ),
  );
}

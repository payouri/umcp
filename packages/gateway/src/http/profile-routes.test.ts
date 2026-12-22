import { describe, expect, test } from 'bun:test';
import { OpenAPIHono } from '@hono/zod-openapi';
import type { ProfilesAdmin } from '../config/profiles.ts';
import type { GuardEnv } from './guard.ts';
import { mountProfileRoutes } from './profile-routes.ts';

describe('mountProfileRoutes', () => {
  test('PUT hands the validated body to replace, hide defaulting to [] and only to {}', async () => {
    const seen: unknown[] = [];
    const admin = {
      replace: async (_name: string, profile: unknown) => {
        seen.push(profile);
        return { servers: ['a'], hide: [], only: {}, etag: 'e' };
      },
    } as unknown as ProfilesAdmin;
    const app = new OpenAPIHono<GuardEnv>();
    mountProfileRoutes(app, admin);

    const answer = await app.request('/api/profiles/work', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'if-match': '"e"' },
      body: JSON.stringify({ servers: ['a'], instructions: 'hi' }),
    });

    expect(answer.status).toBe(200);
    expect(seen).toEqual([
      { servers: ['a'], hide: [], only: {}, instructions: 'hi' },
    ]);
  });
});

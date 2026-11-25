import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  createTokenRoute,
  deleteTokenRoute,
  listTokensRoute,
  whoamiRoute,
} from '@umcp/contracts';
import type { Logger } from '../log/logger.ts';
import {
  TokenExistsError,
  type Tokens,
  TokensUnavailableError,
} from '../tokens/tokens.ts';
import type { GuardEnv } from './guard.ts';

export function mountTokenRoutes(
  app: OpenAPIHono<GuardEnv>,
  tokens: Tokens,
  log: Logger,
): void {
  app.openapi(whoamiRoute, (c) => c.json({ name: c.get('token') }, 200));

  app.openapi(listTokensRoute, (c) => c.json({ tokens: tokens.list() }, 200));

  app.openapi(createTokenRoute, async (c) => {
    const { name } = c.req.valid('json');
    try {
      const created = await tokens.create(name);
      log.info('token.created', { token: c.get('token'), name });
      return c.json(created, 201);
    } catch (error) {
      if (error instanceof TokenExistsError) {
        return c.json({ error: error.message }, 409);
      }
      if (error instanceof TokensUnavailableError) {
        return c.json({ error: error.message }, 503);
      }
      throw error;
    }
  });

  app.openapi(deleteTokenRoute, async (c) => {
    const { name } = c.req.valid('param');
    try {
      if (!(await tokens.revoke(name))) {
        return c.json({ error: `No Jeton named ${name}` }, 404);
      }
      log.info('token.revoked', { token: c.get('token'), name });
      return c.body(null, 204);
    } catch (error) {
      if (error instanceof TokensUnavailableError) {
        return c.json({ error: error.message }, 503);
      }
      throw error;
    }
  });
}

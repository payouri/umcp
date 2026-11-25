import { OpenAPIHono } from '@hono/zod-openapi';
import { healthRoute } from '@umcp/contracts';
import type { Logger } from '../log/logger.ts';
import { guard } from './guard.ts';

export interface AppOptions {
  port: number;
  bearer: string;
  log: Logger;
  version: string;
  /** Milliseconds since the Gateway started listening. */
  uptimeMs(): number;
  /** The `/mcp` handler, or undefined while the Gateway is still starting. */
  mcp(request: Request): Promise<Response> | undefined;
}

export function createApp(options: AppOptions): OpenAPIHono {
  const app = new OpenAPIHono();

  app.use('*', guard(options));

  app.get('/', (c) => c.redirect('/ui/'));

  const mcp = (request: Request) =>
    options.mcp(request) ??
    Promise.resolve(Response.json({ error: 'Starting' }, { status: 503 }));
  app.all('/mcp', (c) => mcp(c.req.raw));
  app.all('/mcp/', (c) => mcp(c.req.raw));

  app.openapi(healthRoute, (c) =>
    c.json(
      {
        status: 'ok' as const,
        version: options.version,
        uptime_s: Math.floor(options.uptimeMs() / 1000),
      },
      200,
    ),
  );
  return app;
}

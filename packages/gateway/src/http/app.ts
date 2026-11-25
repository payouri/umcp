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
  /** False until the Gateway has launched its servers and `/mcp` answers. */
  ready(): boolean;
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

  // `degraded` while `/mcp` still answers 503, so readiness is part of the contract.
  app.openapi(healthRoute, (c) =>
    c.json(
      {
        status: options.ready() ? ('ok' as const) : ('degraded' as const),
        version: options.version,
        uptime_s: Math.floor(options.uptimeMs() / 1000),
      },
      200,
    ),
  );
  return app;
}

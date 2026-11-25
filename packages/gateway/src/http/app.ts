import { Hono } from 'hono';
import type { Logger } from '../log/logger.ts';
import { guard } from './guard.ts';

export interface AppOptions {
  port: number;
  bearer: string;
  log: Logger;
  /** The `/mcp` handler, or undefined while the Gateway is still starting. */
  mcp(request: Request): Promise<Response> | undefined;
}

export function createApp(options: AppOptions): Hono {
  const app = new Hono();
  app.use('*', guard(options));

  const mcp = (request: Request) =>
    options.mcp(request) ??
    Promise.resolve(Response.json({ error: 'Starting' }, { status: 503 }));
  app.all('/mcp', (c) => mcp(c.req.raw));
  app.all('/mcp/', (c) => mcp(c.req.raw));
  return app;
}

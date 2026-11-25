import type { MiddlewareHandler } from 'hono';
import type { Logger } from '../log/logger.ts';
import type { Tokens } from '../tokens/tokens.ts';

/**
 * The `Host` values a request to the listening port may carry. On port 80 the
 * default port is left out of `Host` and `Origin`, so the bare forms are allowed too.
 */
export function allowedHosts(port: number): Set<string> {
  const hosts = new Set([
    `127.0.0.1:${port}`,
    `localhost:${port}`,
    `[::1]:${port}`,
  ]);
  if (port === 80) {
    for (const host of ['127.0.0.1', 'localhost', '[::1]']) {
      hosts.add(host);
    }
  }
  return hosts;
}

export interface GuardEnv {
  Variables: { token: string };
}

/**
 * The global middleware: the `Host`/`Origin` guard against DNS rebinding, then
 * the bearer, which must be a Jeton. Every route goes through it, and the
 * handlers read the Jeton's name from `token`. A refusal writes one `warn` line.
 */
export function guard(options: {
  port: number;
  tokens: Pick<Tokens, 'authenticate' | 'ready'>;
  log: Logger;
}): MiddlewareHandler<GuardEnv> {
  const hosts = allowedHosts(options.port);
  const origins = new Set([...hosts].map((host) => `http://${host}`));

  return async (c, next) => {
    const request = c.req.raw;
    const refuse = (reason: string, status: number, message: string) => {
      options.log.warn('request.rejected', {
        reason,
        method: request.method,
        path: c.req.path,
      });
      return c.json({ error: message }, status as 401 | 403);
    };

    const host = request.headers.get('host') ?? new URL(request.url).host;
    if (!hosts.has(host.toLowerCase())) {
      return refuse('host', 403, 'Forbidden host');
    }
    const origin = request.headers.get('origin');
    if (origin !== null && !origins.has(origin.toLowerCase())) {
      return refuse('origin', 403, 'Forbidden origin');
    }

    // A request that comes in before the Vault is open is not a refused Jeton.
    if (!options.tokens.ready()) {
      return c.json({ error: 'Starting' }, 503);
    }

    const header = request.headers.get('authorization') ?? '';
    const match = /^Bearer (.+)$/i.exec(header);
    const token =
      match === null ? undefined : options.tokens.authenticate(match[1] ?? '');
    if (token === undefined) {
      return refuse('bearer', 401, 'Unauthorized');
    }
    c.set('token', token);
    await next();
  };
}

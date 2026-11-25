import { createHash, timingSafeEqual } from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import type { Logger } from '../log/logger.ts';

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

const digest = (text: string) => createHash('sha256').update(text).digest();

/** Constant-time comparison of two secrets, whatever their lengths. */
export function sameSecret(received: string, expected: string): boolean {
  return timingSafeEqual(digest(received), digest(expected));
}

/**
 * The global middleware: the `Host`/`Origin` guard against DNS rebinding, then
 * the bearer. Every route goes through it. A refusal writes one `warn` line.
 */
export function guard(options: {
  port: number;
  bearer: string;
  log: Logger;
}): MiddlewareHandler {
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

    const header = request.headers.get('authorization') ?? '';
    const match = /^Bearer (.+)$/i.exec(header);
    if (match === null || !sameSecret(match[1] ?? '', options.bearer)) {
      return refuse('bearer', 401, 'Unauthorized');
    }
    await next();
  };
}

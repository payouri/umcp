import type { HttpServer, ServeOptions } from '../platform.ts';

export function serve(options: ServeOptions): Promise<HttpServer> {
  try {
    const server = Bun.serve({
      hostname: options.hostname,
      port: options.port,
      // SSE streams stay idle for long stretches; Gateway timeouts are its own.
      idleTimeout: 0,
      ...(options.ui && {
        routes: {
          '/ui': options.ui as Bun.HTMLBundle,
          '/ui/*': options.ui as Bun.HTMLBundle,
        },
      }),
      fetch: (request) => options.fetch(request),
    });
    return Promise.resolve({
      port: server.port ?? options.port,
      stop: () => server.stop(true),
    });
  } catch (error) {
    return Promise.reject(error);
  }
}

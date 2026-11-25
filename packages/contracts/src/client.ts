import type { RouteConfig } from '@hono/zod-openapi';
import type { z } from 'zod';

type JsonContent = { 'application/json': { schema: z.ZodType } };

/** The JSON schema a route declares for one status, or `never`. */
type BodyOf<R, S extends number> = R extends {
  responses: Record<S, { content: JsonContent }>;
}
  ? R['responses'][S]['content']['application/json']['schema']
  : never;

/** What `call` returns on success: the 200 body, validated. */
export type Response200<R> = z.infer<BodyOf<R, 200>>;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ClientOptions {
  /** Origin of the Gateway; empty means the page's own origin. */
  baseUrl?: string;
  token: string;
  fetch?: typeof fetch;
}

export interface Client {
  /** Calls a body-less route and validates the 200 body against its schema. */
  call<R extends RouteConfig & { method: 'get'; path: string }>(
    route: R,
  ): Promise<Response200<R>>;
}

/**
 * The typed client: it reads the schema from the route, so a response that
 * drifts from `contracts` fails here, not deep in a component.
 */
export function createClient(options: ClientOptions): Client {
  const doFetch = options.fetch ?? fetch;
  return {
    async call(route) {
      const response = await doFetch(`${options.baseUrl ?? ''}${route.path}`, {
        method: route.method.toUpperCase(),
        headers: { authorization: `Bearer ${options.token}` },
      });
      if (response.status !== 200) {
        throw new ApiError(
          response.status,
          `${route.method.toUpperCase()} ${route.path} answered ${response.status}`,
        );
      }
      const schema = (route.responses[200] as { content: JsonContent }).content[
        'application/json'
      ].schema;
      return schema.parse(await response.json()) as Response200<typeof route>;
    },
  };
}

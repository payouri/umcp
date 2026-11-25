import type { RouteConfig } from '@hono/zod-openapi';
import type { z } from 'zod';

type JsonContent = { 'application/json': { schema: z.ZodType } };

/** The JSON schema a route declares for one status, or `never`. */
type BodyOf<R, S extends number> = R extends {
  responses: Record<S, { content: JsonContent }>;
}
  ? R['responses'][S]['content']['application/json']['schema']
  : never;

/**
 * What `call` returns on success: the 200 or 201 body, validated. A route
 * with neither (a 204) gives `undefined`.
 */
export type Response200<R> = [BodyOf<R, 200> | BodyOf<R, 201>] extends [never]
  ? undefined
  : z.infer<BodyOf<R, 200> | BodyOf<R, 201>>;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The JSON the Gateway answered, when it answered one: a 422 lists its errors. */
    readonly body?: unknown,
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

/** What a call sends besides the route: the path parameters, a JSON body, headers. */
export interface CallOptions {
  /** Fills the `{name}` segments of the route's path, encoded. */
  params?: Record<string, string>;
  body?: unknown;
  headers?: Record<string, string>;
  /** The query string, encoded. */
  query?: Record<string, string>;
}

export interface Client {
  /** Calls a route and validates the 200 or 201 body against its schema. */
  call<R extends RouteConfig & { path: string }>(
    route: R,
    options?: CallOptions,
  ): Promise<Response200<R>>;
  /** Same as `call`, and also gives the headers of the answer (an `ETag`). */
  callWithHeaders<R extends RouteConfig & { path: string }>(
    route: R,
    options?: CallOptions,
  ): Promise<{ body: Response200<R>; headers: Headers }>;
  /** For a route that answers a file: its bytes and its headers (`Content-Disposition`). */
  download<R extends RouteConfig & { path: string }>(
    route: R,
    options?: CallOptions,
  ): Promise<{ file: Blob; headers: Headers }>;
}

const fillPath = (path: string, params: Record<string, string> = {}) =>
  path.replace(/\{(\w+)\}/g, (_, key: string) =>
    encodeURIComponent(params[key] ?? ''),
  );

/**
 * The typed client: it reads the schema from the route, so a response that
 * drifts from `contracts` fails here, not deep in a component.
 */
export function createClient(options: ClientOptions): Client {
  const doFetch = options.fetch ?? fetch;

  async function send<R extends RouteConfig & { path: string }>(
    route: R,
    call: CallOptions,
  ) {
    const method = route.method.toUpperCase();
    const path = fillPath(route.path, call.params);
    const query = new URLSearchParams(call.query).toString();
    const target = query === '' ? path : `${path}?${query}`;
    const response = await doFetch(`${options.baseUrl ?? ''}${target}`, {
      method,
      headers: {
        authorization: `Bearer ${options.token}`,
        ...(call.body !== undefined && { 'content-type': 'application/json' }),
        ...call.headers,
      },
      ...(call.body !== undefined && { body: JSON.stringify(call.body) }),
    });
    return { response, method, path };
  }

  async function execute<R extends RouteConfig & { path: string }>(
    route: R,
    call: CallOptions = {},
  ) {
    const { response, method, path } = await send(route, call);
    if (response.status === 204) {
      return { body: undefined as Response200<R>, headers: response.headers };
    }
    const success = response.status === 200 || response.status === 201;
    if (!success) {
      throw new ApiError(
        response.status,
        `${method} ${path} answered ${response.status}`,
        await response.json().catch(() => undefined),
      );
    }
    const declared = route.responses[response.status] as
      | { content: JsonContent }
      | undefined;
    if (declared === undefined) {
      throw new ApiError(
        response.status,
        `${method} ${path} answered ${response.status}, which the route does not declare`,
      );
    }
    const schema = declared.content['application/json'].schema;
    return {
      body: schema.parse(await response.json()) as Response200<R>,
      headers: response.headers,
    };
  }

  return {
    async call(route, call) {
      return (await execute(route, call)).body;
    },
    callWithHeaders: execute,
    async download(route, call = {}) {
      const { response, method, path } = await send(route, call);
      if (response.status !== 200) {
        throw new ApiError(
          response.status,
          `${method} ${path} answered ${response.status}`,
          await response.json().catch(() => undefined),
        );
      }
      return { file: await response.blob(), headers: response.headers };
    },
  };
}

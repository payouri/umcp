import {
  ImageConfigSchema,
  type ImageManifest,
  ImageManifestSchema,
  isExactVersion,
  RegistryTokenSchema,
} from '@umcp/contracts';

/** What a registry says about a tag. */
export interface ImageDigest {
  /** `sha256:…`, the digest the tag points to now. */
  digest: string;
  /** ISO date the image was built, when the registry gives it. */
  publishedAt: string | undefined;
}

export interface ImageRegistry {
  /** Resolves `repository:tag`. Rejects when the registry cannot be read. */
  resolve(repository: string, tag: string): Promise<ImageDigest>;
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const MANIFEST_TYPES = [
  'application/vnd.oci.image.index.v1+json',
  'application/vnd.docker.distribution.manifest.list.v2+json',
  'application/vnd.oci.image.manifest.v1+json',
  'application/vnd.docker.distribution.manifest.v2+json',
].join(', ');

/** Docker Hub is `registry-1.docker.io`, and `nginx` is `library/nginx`. */
function locate(repository: string): { host: string; path: string } {
  const slash = repository.indexOf('/');
  const first = slash === -1 ? '' : repository.slice(0, slash);
  if (
    first !== '' &&
    (first.includes('.') || first.includes(':') || first === 'localhost')
  ) {
    return { host: first, path: repository.slice(slash + 1) };
  }
  const hub = ['docker.io', 'index.docker.io'].includes(first);
  const path = hub ? repository.slice(slash + 1) : repository;
  return {
    host: 'registry-1.docker.io',
    path: path.includes('/') ? path : `library/${path}`,
  };
}

const challengeParam = (header: string, name: string) =>
  new RegExp(`${name}="([^"]*)"`).exec(header)?.[1];

/** Loopback, link-local and private hosts, as a name or an address literal. */
function isLocalHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host.includes(':')) {
    return (
      host === '::' ||
      host === '::1' ||
      /^f[cd]/.test(host) ||
      /^fe[89ab]/.test(host) ||
      host.startsWith('::ffff:')
    );
  }
  const octets = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (octets === null) return false;
  const [a, b] = [Number(octets[1]), Number(octets[2])];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

/** A token realm is followed only when it is `https:` and not a local address. */
function safeRealm(realm: string): string | undefined {
  try {
    const url = new URL(realm);
    return url.protocol === 'https:' && !isLocalHost(url.hostname)
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The registry API v2, asked anonymously (a bearer token when the registry
 * asks for one). The digest comes from the manifest of the tag. The date is
 * the `created` of the image, read from its config, and only a best effort:
 * a registry that does not give it leaves it out.
 */
export function createImageRegistry(
  doFetch: Fetch = (url, init) => fetch(url, init),
): ImageRegistry {
  const tokens = new Map<string, string>();

  async function get(
    host: string,
    path: string,
    scope: string,
    accept: string,
  ): Promise<Response> {
    const url = `https://${host}/v2/${path}`;
    const attempt = (token: string | undefined) =>
      doFetch(url, {
        headers: {
          accept,
          ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
        },
      });
    let response = await attempt(tokens.get(`${host}:${scope}`));
    if (response.status !== 401) return response;
    const challenge = response.headers.get('www-authenticate') ?? '';
    const realm = safeRealm(challengeParam(challenge, 'realm') ?? '');
    if (realm === undefined) return response;
    const query = new URLSearchParams({ scope });
    const service = challengeParam(challenge, 'service');
    if (service !== undefined) query.set('service', service);
    const answer = await doFetch(`${realm}?${query}`, { redirect: 'error' });
    if (!answer.ok) return response;
    const body = RegistryTokenSchema.safeParse(await answer.json());
    const token = body.data?.token ?? body.data?.access_token;
    if (token === undefined) return response;
    tokens.set(`${host}:${scope}`, token);
    response = await attempt(token);
    return response;
  }

  async function created(
    host: string,
    path: string,
    scope: string,
    manifest: ImageManifest,
  ): Promise<string | undefined> {
    let image = manifest;
    if (image.manifests !== undefined) {
      const amd64 = image.manifests.find(
        ({ platform }) =>
          platform?.os === 'linux' && platform.architecture === 'amd64',
      );
      const digest = (amd64 ?? image.manifests[0])?.digest;
      if (digest === undefined) return undefined;
      const response = await get(
        host,
        `${path}/manifests/${digest}`,
        scope,
        MANIFEST_TYPES,
      );
      if (!response.ok) return undefined;
      const parsed = ImageManifestSchema.safeParse(await response.json());
      if (!parsed.success) return undefined;
      image = parsed.data;
    }
    const configDigest = image.config?.digest;
    if (configDigest === undefined) return undefined;
    const response = await get(
      host,
      `${path}/blobs/${configDigest}`,
      scope,
      'application/json',
    );
    if (!response.ok) return undefined;
    const config = ImageConfigSchema.safeParse(await response.json());
    const date = Date.parse(config.data?.created ?? '');
    return Number.isNaN(date) ? undefined : new Date(date).toISOString();
  }

  return {
    async resolve(repository, tag) {
      const { host, path } = locate(repository);
      const scope = `repository:${path}:pull`;
      const response = await get(
        host,
        `${path}/manifests/${tag}`,
        scope,
        MANIFEST_TYPES,
      );
      if (!response.ok) {
        throw new Error(
          `${host} answered ${response.status} for ${repository}:${tag}`,
        );
      }
      const digest = response.headers.get('docker-content-digest') ?? '';
      if (!isExactVersion(digest, 'docker')) {
        throw new Error(`${host} gave no digest for ${repository}:${tag}`);
      }
      const manifest = ImageManifestSchema.safeParse(await response.json());
      if (!manifest.success) {
        throw new Error(
          `${host} gave an unreadable manifest for ${repository}:${tag}`,
        );
      }
      const publishedAt = await created(host, path, scope, manifest.data).catch(
        () => undefined,
      );
      return { digest, publishedAt };
    },
  };
}

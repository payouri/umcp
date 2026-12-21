import { describe, expect, test } from 'bun:test';
import { createImageRegistry } from './image-registry.ts';

const DIGEST = `sha256:${'d'.repeat(64)}`;

/** A registry that wants a bearer token, with an index that points to one manifest. */
function fakeHub(options: { created?: string | undefined } = {}) {
  const urls: string[] = [];
  const doFetch = (url: string, init?: RequestInit): Promise<Response> => {
    urls.push(url);
    const json = (body: unknown, headers: Record<string, string> = {}) =>
      Promise.resolve(Response.json(body, { headers }));
    if (url.startsWith('https://auth.docker.io/token')) {
      return json({ token: 'tok' });
    }
    const auth = new Headers(init?.headers).get('authorization');
    if (auth !== 'Bearer tok') {
      return Promise.resolve(
        new Response('', {
          status: 401,
          headers: {
            'www-authenticate':
              'Bearer realm="https://auth.docker.io/token",service="registry.docker.io"',
          },
        }),
      );
    }
    if (url.endsWith('/manifests/latest')) {
      return json(
        {
          manifests: [
            {
              digest: 'sha256:arm',
              platform: { os: 'linux', architecture: 'arm64' },
            },
            {
              digest: 'sha256:amd',
              platform: { os: 'linux', architecture: 'amd64' },
            },
          ],
        },
        { 'docker-content-digest': DIGEST },
      );
    }
    if (url.endsWith('/manifests/sha256:amd')) {
      return json({ config: { digest: 'sha256:cfg' } });
    }
    if (url.endsWith('/blobs/sha256:cfg')) {
      return json(
        options.created === undefined ? {} : { created: options.created },
      );
    }
    return Promise.resolve(new Response('', { status: 404 }));
  };
  return { doFetch, urls };
}

describe('the image registry', () => {
  test('resolves a Docker Hub tag to its digest and build date, through the token', async () => {
    const hub = fakeHub({ created: '2026-11-01T10:00:00Z' });
    const registry = createImageRegistry(hub.doFetch);
    expect(await registry.resolve('mcp/grafana', 'latest')).toEqual({
      digest: DIGEST,
      publishedAt: '2026-11-01T10:00:00.000Z',
    });
    expect(hub.urls).toContain(
      'https://registry-1.docker.io/v2/mcp/grafana/manifests/latest',
    );
  });

  test('gives the digest alone when the registry has no date', async () => {
    const registry = createImageRegistry(fakeHub().doFetch);
    expect(await registry.resolve('mcp/grafana', 'latest')).toEqual({
      digest: DIGEST,
      publishedAt: undefined,
    });
  });

  test('puts a bare name under library/ and sends other hosts to their own', async () => {
    const hub = fakeHub();
    const registry = createImageRegistry(hub.doFetch);
    await registry.resolve('nginx', 'latest').catch(() => {});
    await registry.resolve('ghcr.io/a/b', 'v1').catch(() => {});
    expect(hub.urls).toContain(
      'https://registry-1.docker.io/v2/library/nginx/manifests/latest',
    );
    expect(hub.urls).toContain('https://ghcr.io/v2/a/b/manifests/v1');
  });

  test('rejects on an unknown tag', async () => {
    const registry = createImageRegistry(fakeHub().doFetch);
    await expect(registry.resolve('mcp/grafana', 'nope')).rejects.toThrow(
      '404',
    );
  });

  test.each([
    'http://auth.example.com/token',
    'file:///etc/passwd',
    'https://127.0.0.1/token',
    'https://localhost:8080/token',
    'https://[::1]/token',
    'https://10.0.0.5/token',
    'https://169.254.169.254/token',
    'https://192.168.1.2/token',
    'https://172.20.0.1/token',
  ])('does not fetch the token realm %s', async (realm) => {
    const urls: string[] = [];
    const doFetch = (url: string): Promise<Response> => {
      urls.push(url);
      return Promise.resolve(
        new Response('', {
          status: 401,
          headers: { 'www-authenticate': `Bearer realm="${realm}"` },
        }),
      );
    };
    const registry = createImageRegistry(doFetch);
    await expect(
      registry.resolve('registry.evil.example/t', 'v1'),
    ).rejects.toThrow('401');
    expect(urls).toEqual(['https://registry.evil.example/v2/t/manifests/v1']);
  });

  test('does not follow a redirect from the token endpoint', async () => {
    const inits: (RequestInit | undefined)[] = [];
    const doFetch = (_url: string, init?: RequestInit): Promise<Response> => {
      inits.push(init);
      return Promise.resolve(
        new Response('', {
          status: 401,
          headers: {
            'www-authenticate': 'Bearer realm="https://auth.example.com/t"',
          },
        }),
      );
    };
    await createImageRegistry(doFetch)
      .resolve('a.io/t', 'v1')
      .catch(() => {});
    expect(inits[1]?.redirect).toBe('error');
  });
});

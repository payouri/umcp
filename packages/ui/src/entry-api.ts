import { queryOptions } from '@tanstack/react-query';
import {
  ApiError,
  type Client,
  createServerRoute,
  type Fault,
  getServerRoute,
  listSecretsRoute,
  putSecretRoute,
  putServerRoute,
} from '@umcp/contracts';
import { faultsOfBody } from './editor-state.ts';

export const SECRETS_KEY = ['secrets'] as const;
export const entryKey = (name: string) => ['entry', name] as const;

export const secretsQueryOptions = (client: Client) =>
  queryOptions({
    queryKey: SECRETS_KEY,
    queryFn: () => client.call(listSecretsRoute),
  });

/** An entry as the file holds it, with the fingerprint a write must send back. */
export const entryQueryOptions = (client: Client, name: string) =>
  queryOptions({
    queryKey: entryKey(name),
    queryFn: async () => {
      const { body, headers } = await client.callWithHeaders(getServerRoute, {
        params: { name },
      });
      return { entry: body, etag: headers.get('etag') ?? undefined };
    },
  });

export async function writeSecrets(
  client: Client,
  secrets: readonly { name: string; value: string }[],
) {
  for (const { name, value } of secrets) {
    await client.call(putSecretRoute, {
      params: { name },
      body: { value },
    });
  }
}

export const createEntry = (
  client: Client,
  name: string,
  entry: Record<string, unknown>,
) => client.call(createServerRoute, { body: { name, entry } });

export const replaceEntry = (
  client: Client,
  name: string,
  entry: Record<string, unknown>,
  etag: string | undefined,
) =>
  client.call(putServerRoute, {
    params: { name },
    body: entry,
    headers: etag === undefined ? {} : { 'if-match': etag },
  });

export type Refusal =
  | { kind: 'changed' }
  | { kind: 'invalid'; faults: Fault[] }
  | { kind: 'failed'; message: string };

/** What a refused write means to the editor: 412 reloads, 422 lists faults. */
export function refusalOf(error: unknown): Refusal {
  if (error instanceof ApiError) {
    if (error.status === 412) return { kind: 'changed' };
    if (error.status === 422) {
      return { kind: 'invalid', faults: faultsOfBody(error.body) };
    }
    if (error.status === 409) {
      return {
        kind: 'failed',
        message:
          'Une entrée porte déjà ce nom, ou le fichier de Config est en erreur.',
      };
    }
  }
  return { kind: 'failed', message: "Le Gateway n'a pas pu écrire l'entrée." };
}

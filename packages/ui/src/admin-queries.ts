import {
  queryOptions,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import {
  type BackupChoice,
  type Client,
  createTokenRoute,
  deleteSecretRoute,
  deleteTokenRoute,
  exportBackupRoute,
  getSettingsRoute,
  inspectBackupRoute,
  listSecretsRoute,
  listTokensRoute,
  patchSettingsRoute,
  putSecretRoute,
  restoreBackupRoute,
  type Settings,
} from '@umcp/contracts';
import { SECRETS_KEY } from './entry-api.ts';
import { STATE_KEY } from './state-query.ts';

export { SECRETS_KEY };
export const TOKENS_KEY = ['tokens'] as const;
export const OPENAPI_KEY = ['openapi'] as const;
export const SETTINGS_KEY = ['settings'] as const;

/**
 * The Secrets as a list. The cache under `SECRETS_KEY` holds the whole body,
 * as `entry-api.ts` reads it too; `select` takes the list out of it.
 */
export function secretsQueryOptions(client: Client) {
  return queryOptions({
    queryKey: SECRETS_KEY,
    queryFn: () => client.call(listSecretsRoute),
    select: (body) => body.secrets,
  });
}

export function tokensQueryOptions(client: Client) {
  return queryOptions({
    queryKey: TOKENS_KEY,
    queryFn: async () => (await client.call(listTokensRoute)).tokens,
  });
}

/** Whether the Gateway serves its OpenAPI document, as `settings.openapi` of the file. */
export function openapiQueryOptions(client: Client) {
  return queryOptions({
    queryKey: OPENAPI_KEY,
    queryFn: async () => (await client.call(getSettingsRoute)).openapi === true,
  });
}

/** The settings the file sets: a missing one is at its default. */
export function settingsQueryOptions(client: Client) {
  return queryOptions({
    queryKey: SETTINGS_KEY,
    queryFn: () => client.call(getSettingsRoute),
  });
}

/** A write to a Secret changes the entries that use it, so the state is fetched again too. */
function useRefreshSecrets() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: SECRETS_KEY }),
      queryClient.invalidateQueries({ queryKey: STATE_KEY }),
    ]);
}

export function useWriteSecret(client: Client) {
  const refresh = useRefreshSecrets();
  return useMutation({
    mutationFn: ({ name, value }: { name: string; value: string }) =>
      client.call(putSecretRoute, { params: { name }, body: { value } }),
    onSettled: refresh,
  });
}

export function useDeleteSecret(client: Client) {
  const refresh = useRefreshSecrets();
  return useMutation({
    mutationFn: (name: string) =>
      client.call(deleteSecretRoute, { params: { name } }),
    onSettled: refresh,
  });
}

export function useExportBackup(client: Client) {
  return useMutation({
    mutationFn: (passphrase: string) =>
      client.download(exportBackupRoute, { body: { passphrase } }),
  });
}

export function useInspectBackup(client: Client) {
  return useMutation({
    mutationFn: (body: { file: string; passphrase: string }) =>
      client.call(inspectBackupRoute, { body }),
  });
}

export function useRestoreBackup(client: Client) {
  const refresh = useRefreshSecrets();
  return useMutation({
    mutationFn: (body: {
      file: string;
      passphrase: string;
      choices: Record<string, BackupChoice>;
    }) => client.call(restoreBackupRoute, { body }),
    onSettled: refresh,
  });
}

export function useCreateToken(client: Client) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) =>
      client.call(createTokenRoute, { body: { name } }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: TOKENS_KEY }),
  });
}

export function useRevokeToken(client: Client) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) =>
      client.call(deleteTokenRoute, { params: { name } }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: TOKENS_KEY }),
  });
}

/**
 * The answer is what the file holds now. The document itself follows the hot
 * reload, so the cache takes the answer instead of probing the document again.
 */
export function useSetOpenapi(client: Client) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) =>
      client.call(patchSettingsRoute, { body: { openapi: enabled } }),
    onSuccess: (settings) =>
      queryClient.setQueryData(OPENAPI_KEY, settings.openapi === true),
  });
}

export function useSetSettings(client: Client) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (
      change: Pick<Settings, 'idleTimeout' | 'gatewayMemoryMax' | 'logLevel'>,
    ) => client.call(patchSettingsRoute, { body: change }),
    onSuccess: (settings) => {
      queryClient.setQueryData(SETTINGS_KEY, settings);
      queryClient.setQueryData(OPENAPI_KEY, settings.openapi === true);
    },
  });
}

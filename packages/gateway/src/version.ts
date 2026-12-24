// Replaced by a literal when tools/build.ts is given a version. Not a
// `process.env` read: one left unreplaced would follow the environment of the
// running Gateway.
declare const UMCP_BUILD_VERSION: string | undefined;

/**
 * The Gateway's version. `/health` reports it, and the MCP handshake sends it
 * both to Sessions (serverInfo) and to the aggregated servers (clientInfo).
 * `0.0.0-dev` outside a release.
 */
export const GATEWAY_VERSION =
  typeof UMCP_BUILD_VERSION === 'undefined' ? '0.0.0-dev' : UMCP_BUILD_VERSION;

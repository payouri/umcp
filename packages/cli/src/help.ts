export const HELP = `umcp, the universal MCP gateway

Usage:
  umcp                              show this help
  umcp serve [--port <n>] [--log-payloads] [--log-format json|pretty]
                                    run the Gateway (default port 7337)
  umcp modules <module>             run one Module of the in-house server over stdio
  umcp install [--at-boot] [--token-to settings|environment.d|stdout] [--no-claude]
                                    install or update the systemd --user service
  umcp uninstall [--purge]          remove the service and the binary
                                    (--purge also erases Config, Vault, key and state)

Environment:
  UMCP_TOKEN                        the bearer every request to the Gateway must carry
`;

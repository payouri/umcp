export const HELP = `umcp, the universal MCP gateway

Usage:
  umcp                              show this help
  umcp serve [--port <n>] [--log-format json|pretty] [--log-payloads]
                                    run the Gateway (default port 7337)
                                    --log-payloads writes the arguments and results of
                                    every tool call to the log, in debug, masked
  umcp modules <module>             run one Module of the in-house server over stdio
  umcp install [--at-boot] [--token-to settings|environment.d|stdout] [--no-claude]
                                    install or update the systemd --user service
  umcp uninstall [--purge]          remove the service and the binary
                                    (--purge also erases Config, Vault, key and state)
`;

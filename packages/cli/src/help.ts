export const HELP = `umcp, the universal MCP gateway

Usage:
  umcp                              show this help
  umcp serve [--port <n>] [--host <ip>] [--log-format json|pretty] [--log-payloads]
                                    run the Gateway (default port 7337, on 127.0.0.1)
                                    --host listens on another address: for a container,
                                    where the host publishes the port on its loopback
                                    --log-payloads writes the arguments and results of
                                    every tool call to the log, in debug, masked
  umcp modules <module>             run one Module of the in-house server over stdio
  umcp install [--at-boot] [--token-to settings|environment.d|stdout] [--no-claude]
                                    install or update the service (systemd --user, or a launchd agent on macOS)
  umcp uninstall [--purge]          remove the service and the binary
                                    (--purge also erases Config, Vault, key and state)
  umcp token <name>                 make a Jeton in the Vault and print it once,
                                    with the key the Gateway reads (for a container)
`;

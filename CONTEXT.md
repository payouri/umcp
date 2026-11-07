# Gateway MCP universel

Un daemon local qui lance une seule fois les serveurs MCP partageables et les expose à toutes les sessions Claude Code sur un endpoint HTTP unique, pour qu'une session de plus ne relance aucun process MCP.

## Language

**Gateway**:
Le daemon unique, local, qui agrège les serveurs MCP et les expose en streamable HTTP.
_Avoid_: proxy, hub, broker

**Session**:
Une instance de client MCP (typiquement Claude Code) connectée au Gateway.
_Avoid_: client, instance

**Serveur agrégé**:
Un serveur MCP tiers lancé et routé par le Gateway, partagé par toutes les Sessions.
_Avoid_: backend, upstream, downstream

**Serveur partageable**:
Un serveur MCP dont une seule instance peut servir N Sessions sans fuite d'état entre elles ; seul un Serveur partageable peut devenir un Serveur agrégé.
_Avoid_: stateless server

**Serveur par session**:
Un serveur MCP qui porte un état propre à une Session (navigateur, profiler) et reste lancé en stdio par chaque Session, hors du Gateway.
_Avoid_: stateful server

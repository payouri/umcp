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
Une entrée de config du Gateway : un serveur MCP, tiers ou maison, lancé et routé par le Gateway, partagé par toutes les Sessions. Deux entrées du même paquet (un `mongodb-mcp-server` par cluster) sont deux Serveurs agrégés distincts.
_Avoid_: backend, upstream, downstream

**Serveur maison**:
Le Serveur agrégé écrit dans ce repo, qui expose les APIs internes à raison d'un Module par API.
_Avoid_: serveur d'APIs internes, internal-apis

**Module**:
La partie du Serveur maison qui enveloppe une API interne ; ses tools portent le préfixe `<api>_` et sa config vient des variables `<API>_*`.
_Avoid_: plugin, adapter, connecteur

**API interne**:
Une API HTTP que l'opérateur possède et qui n'a pas de serveur MCP propre (par exemple l'API que consulte le Module fs).
_Avoid_: API maison

**Serveur partageable**:
Un serveur MCP dont une seule instance peut servir N Sessions sans fuite d'état entre elles ; seul un Serveur partageable peut devenir un Serveur agrégé.
_Avoid_: stateless server

**Serveur par session**:
Un serveur MCP qui porte un état propre à une Session ou à son projet (navigateur, dossier de lancement) et reste lancé en stdio par chaque Session, hors du Gateway.
_Avoid_: stateful server

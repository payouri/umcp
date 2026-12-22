# TypeScript sur Bun 1.4, API Bun confinées, un seul binaire

Le Gateway et le serveur maison s'écrivent en **TypeScript** et tournent sous **Bun ≥ 1.4**, avec le SDK MCP v2 (`@modelcontextprotocol/server` et `/client` 2.4) sans surcouche. Les API `Bun.*` sont confinées dans une seule couche d'adaptation, pour pouvoir repasser sous Node sans réécriture. En prod, tout tient dans **un seul binaire** `bun build --compile` : le Gateway relance ce binaire, via une sous-commande, pour démarrer le serveur maison.

## Pourquoi TypeScript

- Le SDK TS v2 fournit déjà le cœur validé par le spike : client partagé, streamable HTTP, révision `2026-07-28` sans état.
- C'est le langage du serveur HTTP que le Module fs appelle. Le Module fs peut donc réutiliser le client de contrats de ce serveur (zod 4), ce qu'il ne pourrait pas faire en Python.
- L'UI d'administration partage ses types avec le back.
- Les atouts de Python ne départagent pas. `sqlcipher3` devient inutile si les credentials sont chiffrés au niveau applicatif, avec une clé dans libsecret, ce qui marche dans les deux langages. Et `killpg` est remplacé par la gestion de l'arbre de process par le Gateway, qui se fait de toute façon.

## Pourquoi Bun plutôt que Node

Ce n'est pas d'abord la RAM au repos. Bun 1.4.4 pèse 57 Mio de RSS, contre 105 pour Node 26. Mais en **PSS**, la mesure du critère, un Gateway Node partage ses ~59 Mio de pages de binaire avec les Serveurs agrégés tiers, presque tous en Node : au repos, les deux runtimes sont à peu près à égalité. L'avantage durable de Bun porte sur la mémoire anonyme, environ ×2 (25 Mio contre 46), celle qui grossit avec les clients stdio, l'UI et SQLite.

Ce qui départage :

- `bun build --compile` est mûr ; l'équivalent Node (SEA) est encore « Active development ».
- `Bun.spawn({ cgroup })` place chaque Serveur agrégé dans sa sous-cgroup avant l'exec, sans course.
- `Bun.secrets` (libsecret), `bun:sqlite` et le serveur `fetch` natif sont intégrés, sans addon.

**Risques acceptés** :

- une base réécrite de Zig vers Rust en août 2026 ;
- le segfault HTTP oven-sh/bun#15281, toujours ouvert ;
- pas d'`EPIPE` sur `child.stdin` (oven-sh/bun#45882) ;
- une CI du SDK qui ne teste pas le spawn stdio sous Bun.

Le spike a montré qu'un redémarrage du Gateway ne coûte qu'un appel, car Claude Code rouvre son flux en ~1 s. Un crash suivi d'un `Restart=` systemd est donc gênant, pas bloquant.

**Conditions** :

- Bun ≥ 1.4, car la 1.3 consomme plus de RAM que Node ;
- une garde `Host`/`Origin` posée devant `Bun.serve`, que `createMcpHandler` n'arme pas ;
- l'arbre de process de chaque Serveur agrégé géré par le Gateway, car le SDK ne tue que l'enfant direct ;
- un test d'intégration du client stdio sous Bun dans notre CI.

## Couche d'adaptation, sans repli testé

Les quatre points de contact avec Bun vivent dans une seule couche : `Bun.serve`, `Bun.spawn`, `bun:sqlite` et `Bun.secrets`. Tout le reste n'emploie que les API web (`Request`/`Response`, WebCrypto) et les modules `node:` communs aux deux runtimes. On n'écrit **ni adaptateur Node ni job CI Node** en V1 : un repli que personne n'exécute pourrit en silence. La couche sert déjà ailleurs :

- elle accueille les faux des tests unitaires ;
- elle porte les deux spawns : sous-cgroup sous systemd en V1, groupe de process sous launchd en V1.1.

Si un bug Bun bloque, le passage à Node se limite à ces quatre adaptateurs ; le handler `fetch` du SDK v2 tourne sous Node via `toNodeHandler`.

## Un seul binaire

- Un artefact à installer et à épingler, pointé par `ExecStart=`. La machine n'a besoin d'aucun runtime pour le Gateway.
- Le Gateway et le serveur maison mappent le même fichier : ils se partagent les ~31 Mio de pages du runtime.
- Compilé, le serveur pèse 50 Mio de RSS, contre 57 sous `bun`.
- En dev, on lance `bun` directement sur les sources.

**Conséquence** : pas d'addon N-API. Sous `--compile`, un addon garde le chemin de la machine de build (oven-sh/bun#48126). Le stockage chiffré s'appuiera donc sur WebCrypto et `Bun.secrets`, jamais sur un SQLite chiffré : `bun:sqlite` ne chiffre pas, et `better-sqlite3-multiple-ciphers` est un addon. *Précisé par l'ADR 0003 : en V1, la clé maître du Coffre vient de `systemd-creds` ; `Bun.secrets` ne sert qu'au Keychain, en V1.1 sous macOS.*

## Options écartées

| Option | Motif |
| --- | --- |
| Python + FastMCP | Pas de binaire unique first-party, RAM au niveau de Node, et le Module fs ne pourrait pas réutiliser le client de contrats. |
| Node 26 LTS | Plus mûr, PSS équivalent au repos. Mais SEA expérimental, cgroup posée après le spawn (course), libsecret via un addon. |
| FastMCP TS ou autre surcouche | Encore sur le SDK v1, et ~30 Mio de plus que le SDK v2 nu. |
| Repli Node testé en CI | Des adaptateurs et un job à maintenir pour un risque hypothétique ; impose aussi un lanceur de tests commun aux deux runtimes. |
| Bun partout, sans couche | Un passage à Node deviendrait une réécriture imprévisible, sur une base jeune. |
| Deux binaires | 2 × 110 Mo sur disque, et aucune page partagée. |

## D'où viennent ces constats

- **Bun comme runtime.** Un banc de mesure donne Bun 1.4 viable avec le SDK TS v2. Le SDK teste Bun en CI, mais en streamable HTTP seulement : le client stdio y fonctionne sans y être testé. Un serveur MCP à 1 tool pèse 57 Mio de RSS sous Bun 1.4.4 (50 compilé), 105 sous Node 26.4 et 104 sous FastMCP Python. `bun:sqlite` ne chiffre pas, et `bun build --compile` produit un binaire unique de 110 Mo. Ni Bun ni Node ne propagent un signal à leurs enfants, et le SDK ne tue que l'enfant direct.
- **Spike MCPHub.** Le spike a montré qu'un redémarrage du Gateway ne coûte qu'un appel, car Claude Code 2.1.312 rouvre `subscriptions/listen` environ 1 s après la coupure du flux.
- **Décision sur le langage et le runtime.** Elle reprend les points ci-dessus : TypeScript, Bun ≥ 1.4 avec le SDK v2 seul, un repli vers Node qui reste une règle de structure sans être testé, un seul binaire `bun build --compile`. Les versions exactes et la politique de montée de version de Bun se règlent à part, avec la stack du monorepo, et le framework de l'UI avec l'UI d'administration.

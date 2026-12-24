# Spec du scaffold : Gateway MCP universel

Ce document donne l'état final de chaque décision, avec assez de détail pour qu'une session d'implémentation le découpe en tickets et code le V0 puis la V1 sans rien trancher de nouveau.

## Comment le lire

- **Vocabulaire** : les termes du domaine (Gateway, Session, Serveur agrégé, Profil, Instantané, Coffre, Jeton…) sont définis dans [`CONTEXT.md`](../CONTEXT.md). Ce document les emploie dans ce sens et ne les redéfinit pas.
- **Motifs** : le pourquoi des quatre choix structurants est dans les ADR de [`docs/adr/`](adr/). Ici, on ne garde que la règle.
- **Historique** : le document donne l'état après tous les amendements des décisions successives. Il n'a pas besoin d'autre source pour coder. Les options écartées les plus lourdes sont résumées dans les ADR.
- **« À vérifier au V0 »** marque une hypothèse technique qu'aucun essai n'a encore confirmée. Toutes sont regroupées dans le jalon V0 (section 15.1), avec leur repli.
- **« Laissé à l'implémentation »** marque un détail que la carte n'a pas tranché parce qu'il ne change aucun comportement visible. La session d'implémentation le choisit librement.
- **Langue** : la doc est en français, le code en anglais, l'UI dans les deux langues (section 11.7). La table de correspondance est en section 3.4.

### Livrables

| Livrable | Section |
| --- | --- |
| 1. Recommandation : construire ou adopter | [2](#2-construire-le-gateway-livrable-1) et [ADR 0001](adr/0001-construire-le-gateway.md) |
| 2. Arborescence du repo | [3](#3-arborescence-du-repo-livrable-2) |
| 3. Stack et dépendances épinglées | [4](#4-stack-et-dépendances-livrable-3) et [ADR 0002](adr/0002-typescript-sur-bun.md) |
| 4. Format du fichier de config et exemple | [6](#6-la-config-livrable-4) |
| 5. Déploiement local et `claude mcp add` | [14](#14-déploiement-local-livrable-5) |
| 6. Jalons | [15](#15-jalons-livrable-6) |
| 7. Mesure de la RAM avant et après | [16](#16-mesure-de-la-ram-livrable-7) |
| 8. Questions ouvertes pour le mainteneur | [17](#17-questions-ouvertes-pour-le-mainteneur-livrable-8) |

Les sections 5 et 7 à 13 décrivent le comportement du Gateway : protocole, Profils, lancement, supervision, Coffre, API, UI, Serveur maison et logs.

## 1. Objectif, critères et périmètre

Une Session Claude Code ouverte en plus ne relance plus aucun process MCP. Un daemon local, le Gateway, lance une seule fois chaque Serveur partageable et expose ses tools sur un endpoint streamable HTTP.

### 1.1 Critères de succès

Les cinq critères de succès. La recette de la V1 (section 15.2) les prouve un par un.

1. **Une seule entrée MCP HTTP, et aucun Serveur partageable en stdio.** Les Sessions n'ont que l'entrée `umcp`, ni dans `~/.claude.json` ni dans les `.mcp.json` des projets. Les Serveurs par session (chrome-devtools, shadcn) restent en stdio dans chaque Session : ils sortent du critère.
2. **Chaque Serveur agrégé tourne au plus une fois**, quel que soit le nombre de Sessions.
3. **La RAM reste stable entre 1 et 5 Sessions**, mesurée sur les Serveurs agrégés seulement :
   - le MainPID du Gateway au repos pèse au plus **100 Mio de PSS**, au démarrage comme au retour au repos ;
   - une Session de plus coûte au plus **10 Mio** à la cgroup de l'unit, Serveurs agrégés préchauffés ;
   - après 1 h à N = 5, le MainPID n'a pas pris plus de **10 Mio**.

   Méthode et seuils : section 16.
4. **Ajouter un Serveur agrégé ne demande aucune modification de config côté client.** Il apparaît dans le Profil `all`, dans `/mcp` tant qu'aucun Profil par défaut n'est actif, et dans chaque Profil qui l'inclut. Modifier le contenu d'un Profil ou changer le Profil par défaut se fait aussi côté Gateway seulement. Seul le choix du Profil d'un projet touche le client, une fois par projet. Les Sessions déjà ouvertes reçoivent le changement par `list_changed`, **au mieux** : il n'est garanti qu'à la Session suivante, ou après un Reconnect dans `/mcp` (trois limites de Claude Code, voir section 5.4).
5. **Le Gateway démarre seul et redémarre après un crash** : à l'ouverture de session par défaut, au boot avec `umcp install --at-boot`, et `Restart=on-failure` le relance.

### 1.2 Périmètre de la V1

- **Plateformes** : Linux avec `systemd --user`, macOS avec launchd, et le Gateway en conteneur Docker (section 14.8).
- **Inclus** : le Gateway, son UI d'administration, le Serveur maison avec un Module pilote (`fs`), le service systemd, la doc de branchement.
- **Le Gateway agrège des tools et des instructions, rien d'autre.** Il n'annonce aux Sessions ni resources ni prompts, donc pas de `resources.subscribe`. Aucun serveur du parc n'en dépend, et les ajouter plus tard ne casse aucune Config.

### 1.3 Hors périmètre

- **Serveurs par session** (chrome-devtools, shadcn) : ils gardent un état propre à une Session ou à un dossier, et restent en stdio.
- **latitude** : MCP distant, à brancher en HTTP direct dans Claude Code (ce qui supprime `mcp-remote`). Le Gateway n'agrège que du stdio.
- **Multi-utilisateur, RBAC, exposition sur Internet.** Le service écoute sur `127.0.0.1` seulement.
- **Les APIs internes au-delà de la pilote** : elles s'ajouteront comme Modules, sans décision d'architecture.
- **Les gains rapides sans Gateway** (installation sans wrapper `npm exec`, retrait du `mongodb-mcp-server` 1.10 du scope user) : une action ponctuelle hors de ce projet. Le « avant » reste la baseline mesurée.
- **Flux SSE et notifications bureau ou push de l'UI** : un effort futur.
- **Une version publique de l'outil** : elle arrive en V1.6 (section 15.8).

## 2. Construire le Gateway (livrable 1)

**On construit le Gateway, UI comprise.** On reprend les idées des gateways existants, pas leur code : ni NOTICE ni stack héritée. La recommandation argumentée d'une page est l'[ADR 0001](adr/0001-construire-le-gateway.md).

En bref : sur 11 gateways étudiés, aucun ne remplit le critère clé du projet, une UI qui gère les serveurs et des credentials chiffrés au repos, jamais réaffichés. MCPHub 1.2.2, le plus proche, demanderait un fork profond pour les secrets, sur un upstream qui modifie près de 200 fichiers par semaine, et pèse 156 Mio au repos contre 57 pour un serveur Bun nu. Il n'y a pas d'intérim MCPHub.

L'ADR liste les comportements de MCPHub à reproduire et ses pièges à éviter. Ce spec couvre chacun d'eux :

| Comportement ou piège | Section |
| --- | --- |
| Un client partagé par Serveur agrégé, appels concurrents compris | 5.2 |
| Un Instantané persistant qui sert `tools/list` sans lancer les serveurs | 9.6 |
| Le chemin `2026-07-28` sans état, qui survit à un redémarrage | 5.2 |
| Coupure immédiate des flux `subscriptions/listen` à l'arrêt | 9.5 |
| Piège : la fin d'un process stdio non détectée | 9.2 |
| Piège : tout l'env du Gateway transmis aux serveurs | 8.5 |
| Piège : `$VAR` expansé dans `args` sans échappement | 8.6 |
| Piège : `/health` qui confond un serveur endormi et un serveur crashé | 9.7, 9.8 |
| Piège : un Profil inconnu servi en 200 avec 0 tool | 7.2 |
| Piège : les instructions des serveurs non relayées | 7.4 |

## 3. Arborescence du repo (livrable 2)

### 3.1 Noms

- Le binaire s'appelle **`umcp`**, comme l'entrée documentée côté client (les tools y apparaissent en `mcp__umcp__…`).
  - `umcp serve --port <n>` lance le Gateway. C'est la commande d'`ExecStart=`.
  - `umcp modules <module>` lance un Module du Serveur maison en stdio.
  - `umcp install` et `umcp uninstall` installent et retirent le service (section 14.4).
  - `umcp` seul affiche l'aide.
- L'unit s'appelle `umcp.service`, les paquets internes `@umcp/*`.
- Les dossiers XDG et la credential systemd gardent le nom long : `universal-mcp/`, `universal-mcp-key`.

### 3.2 Un Serveur agrégé par Module

`umcp modules <module>` ne lance qu'un Module. Chaque Module a sa propre entrée dans la Config, qui porte son nom :

```jsonc
"fs": { "command": "umcp", "args": ["modules", "fs"], "env": { … } }
```

Le nom de l'entrée sert de préfixe aux tools (section 5.3) : la règle « pas de double préfixe » ne tient que si l'entrée porte le nom du Module. Le Gateway sait aussi quel Module une entrée lance, donc quelles variables `<API>_*` vérifier avant le lancement (`config_missing`). Chaque Module a son propre lazy-load, sa propre inactivité et ses propres crashs. Le coût est d'un process par Module actif, qui partage les pages du binaire avec le Gateway.

### 3.3 Arborescence

```
package.json            workspaces, catalog, overrides zod, packageManager bun@1.5.0, scripts test:* et build
bunfig.toml             linker isolated, exact, minimumReleaseAge, plugin tailwind, preload de test
.oxfmtrc.json           format et tri des imports (4.3)
.oxlintrc.json          lint : catégorie correctness, règles TypeScript typées et règles maison du 4.3, dont celle qui confine Bun (3.5)
tsconfig.base.json      strict, verbatimModuleSyntax
bun.lock
.github/workflows/ci.yml   un job par couche : lint, unit, integration, e2e, e2e cgroup
examples/config.jsonc   la Config d'exemple (6.10), validée par un test contre le schéma
tools/measure/measure.py     le script de mesure de la RAM, sert à la recette
tools/check-bun-version.ts   preload de test : échoue si Bun.version diffère de l'épingle
tools/test-home.sh           lance une commande sous un HOME temporaire, supprimé ensuite (3.6)
tools/check-test-home.ts     preload de test : échoue si HOME n'est pas celui de tools/test-home.sh
tools/build.ts               le build du binaire, par Bun.build avec le plugin Tailwind (3.5)
tools/tailwind-version.ts    vérifie que le catalog épingle le Tailwind du plugin (4.4)
tools/check-workspace.ts     vérifie les dépendances entre paquets contre le tableau ci-dessous (test unitaire)
tools/check-lint-directives.ts  étape de lint : refuse une suppression oxlint sans raison (4.3)
tools/lint/no-mock-module.ts    plugin JS d'oxlint qui interdit mock.module (4.3)
tools/lint/no-raw-text.ts       plugin JS d'oxlint qui refuse un texte de l'UI hors du catalogue (11.7)
tools/claude-hook.ts         hooks Claude Code : oxfmt puis oxlint sur le fichier édité, porte de fin à l'arrêt
tools/claude-hook.sh         lance claude-hook.ts avec le Bun de ~/.bun, depuis la racine du projet
.claude/settings.json   branche ces hooks, facultatifs : la CI reste la porte
docs/spec.md  docs/adr/  docs/branchement.md
CONTEXT.md  CLAUDE.md  AGENTS.md
CODING_STANDARDS.md     les règles de code qu'aucun outil ne tranche, lues par /code-review
dist/umcp               sortie du build --compile, ignorée par git

packages/
  cli/
    src/main.ts           lit la sous-commande, route, affiche l'aide sinon
    src/commands/serve.ts     --port, --log-payloads, --log-format ; construit la plateforme,
                              appelle createGateway, puis platform.serve
    src/commands/modules.ts   <module> ; démarre ce Module en stdio
    src/commands/install.ts   installation et mise à jour du service (14.4)
    src/commands/install/umcp.service   l'unit, importée en texte et embarquée dans le binaire
    src/commands/uninstall.ts
  gateway/
    src/gateway.ts        createGateway(deps) : assemble le Gateway
    src/paths.ts          chemins XDG (config, state, data)
    src/log/              logger maison, masquage compris (13)
    src/otel/             export OTLP derrière le logger : la file, et le SDK chargé par import() (13)
    src/http/             app Hono, middleware Host/Origin et bearer, /health, redirection / → /ui/
    src/api/              implémentation des routes /api/, ETag / If-Match, /api/state, préchauffer, arrêter tout
    src/mcp/              /mcp et /mcp/<profil> : Sessions, Profils, table des Noms exposés,
                          assemblage des instructions, relais (progress, annulation, plus tard elicitation)
    src/servers/          cycle de vie d'un Serveur agrégé : états, lazy-load, inactivité, backoff,
                          en échec, Découverte, transport stdio maison
    src/snapshots/        Instantanés sous $XDG_STATE_HOME
    src/launch/           parseurs npx, uvx, node, docker ; magasin de paquets ; runtimes téléchargés ;
                          runtimes.json (versions et SHA-256, fixés par release) ; env transmis ; ${VAR}
    src/config/           lecture JSONC, rechargement à chaud, écritures feuille par feuille,
                          config.schema.json écrit au démarrage
    src/vault/            Coffre (AES-GCM, clé systemd-creds), Secrets, Jetons, sauvegarde .age
    src/problems/         Problèmes déduits de l'état, Erreurs d'exécution en mémoire
    test/integration/     un vrai client du SDK MCP contre createGateway, en process
    test/fixtures/        faux serveurs MCP stdio écrits avec le SDK
  platform/
    src/platform.ts       l'interface Platform : le système, et l'horloge (now, timers)
    src/bun/              serve, spawn avec cgroup, repli en groupe de process, appels systemd-creds, horloge réelle
    src/fake/             le faux injecté par les tests, avec une horloge qui n'avance que par advance()
  contracts/
    src/config/           schémas zod de la Config, parsing d'un collage mcpServers
    src/api/              schémas des corps (ServerState, Problem…) et définitions des routes
    src/client.ts         client typé : call(route, { params, query, body }), réponse validée
  ui/
    index.html, styles.css, components.json
    src/main.tsx, src/app.tsx (routes wouter)
    src/sections/         servers, profiles, secrets, tokens, backup
    src/components/ui/    composants shadcn copiés
    src/lib/
  modules/
    src/main.ts           serveur MCP stdio : lit <module> et n'enregistre que lui
    src/registry.ts       Modules connus (nom → définition), lu par le Gateway pour config_missing
    src/http/             helper commun : auth, timeout, extraction du code métier, classement des erreurs
    src/trace.ts          contexte de trace de l'appel en cours, repris dans les requêtes HTTP (12.2)
    src/fs/module.ts      préfixe fs_, variables FS_BASE_URL / FS_API_KEY, auth x-api-key
    src/fs/tools/         un fichier par tool : list-directory.ts, search.ts
    src/fs/schemas.ts     schémas de réponse écrits à la main, limités aux champs lus
    src/fs/openapi/       si l'API publie un OpenAPI : snapshot.json et schemas.gen.ts, commités
    scripts/gen-schemas.ts   régénère schemas.gen.ts depuis le snapshot
  e2e/                    tests du binaire compilé (UMCP_BIN, par défaut dist/umcp)
```

Les paquets sont à plat sous `packages/`. On n'en crée que là où une frontière doit tenir : navigateur ou Bun, process distinct, API `Bun.*` confinées. Tous les Modules vivent dans un seul paquet, avec un dossier par Module.

| Paquet | Dépend de |
| --- | --- |
| `cli` | `gateway`, `platform`, `modules`, `ui` (import HTML), `contracts` (client des sous-commandes d'admin) |
| `gateway` | `contracts`, `platform` (type seul), `modules` (`registry`) |
| `ui` | `contracts`, `gateway`, `platform` |
| `e2e` | `contracts` |
| `modules`, `platform`, `contracts` | aucun paquet du repo |

`ui` ne dépend de `gateway` et de `platform` que dans ses `devDependencies` : ses tests branchent le client de `contracts` sur un `createGateway` en process, avec la plateforme factice. Aucun fichier de `src` hors des tests ne les importe.

Le logger vit dans `gateway`, et les Modules l'emploient aussi (section 13). *Laissé à l'implémentation* : le logger peut sortir dans un petit paquet partagé si l'import depuis `modules` crée un cycle.

### 3.4 Langue du code

Le code est en anglais : dossiers, types, champs d'API. Le glossaire reste en français. La colonne *Avoid* de `CONTEXT.md` ne s'applique qu'à la prose.

| Glossaire | Code |
| --- | --- |
| Gateway, Session, Agent, Module, Config, Secret | `gateway`, `session`, `agent`, `module`, `config`, `secret` |
| Serveur agrégé | `server` |
| Profil, Profil par défaut | `profile`, `defaultProfile` |
| Instantané | `snapshot` |
| Nom exposé | `exposedName` |
| Découverte | `discovery` |
| En échec | `failed` |
| Problème, Erreur d'exécution | `problem`, `runtimeError` |
| Version par défaut | `defaultVersion` |
| Coffre | `vault` |
| Jeton | `token` |
| Collecteur | `collector` |

### 3.5 Règles de structure

- **La couche Bun est imposée par oxlint.** La configuration pose `no-restricted-globals` sur `Bun` et `no-restricted-imports` sur `bun` et `bun:*`, avec trois exceptions : `packages/platform/**` et `bun:test` dans les `*.test.ts` par `overrides`, et `tools/build.ts` par une suppression commentée. Ce dernier est un outil de build qui n'entre pas dans le binaire : il appelle `Bun.build`, seule voie qui applique le plugin Tailwind au `--compile` (section 15.1, résultats de la chaîne de build). La CI échoue sur la règle. Réserver `@types/bun` à `platform` ne suffirait pas, puisque tous les tests importent `bun:test`.
- **`cli` est la racine de composition.** `gateway` ne connaît que le type `Platform` et reçoit une instance par `createGateway({ platform, … })`. `cli` construit la vraie plateforme, importe `@umcp/ui/index.html` et passe le tout à `platform.serve`. Ni `gateway` ni `platform` ne dépendent de `ui`.
- **Un seul `main`.** Les sous-commandes sont des fichiers de `commands/`. Une sous-commande future (`init`, `migrate`…) qui agit sur un Gateway lancé passe par l'API d'admin avec le client de `contracts` ; si elle agit hors ligne sur la Config, elle importe `gateway/config`. Les arguments se lisent avec `parseArgs` de `node:util`, sans framework CLI.
- **`@umcp/contracts` porte tout ce qui traverse le fichier ou le réseau.** Les routes de l'API d'admin y sont des objets au format de `createRoute` (`@hono/zod-openapi`). `gateway` les implémente par `app.openapi(route, handler)`. L'UI, `e2e` et les sous-commandes d'admin appellent l'API par le client typé de `contracts`, qui valide chaque réponse. Le front ne compile pas contre le code du Gateway, et le client RPC `hc` de Hono n'est pas utilisé.
- **Dev** : `bun packages/cli/src/main.ts serve --port …`. **Build** : `bun run build`, qui lance `tools/build.ts` : `Bun.build` avec le plugin Tailwind, compilé pour `bun-linux-x64` et `bun-darwin-arm64`. Le binaire de la machine qui construit sort dans `dist/umcp`, l'autre dans `dist/umcp-<cible>` (section 14.8). `--target bun-linux-arm64` (ou `bun-linux-x64`, `bun-darwin-arm64`) ne construit que cette cible ; sur une machine arm64, le build sans option compile aussi la cible de la machine, qui sort dans `dist/umcp`.

### 3.6 Tests

- Les tests unitaires sont à côté du code (`foo.test.ts`). L'intégration d'un paquet va dans `packages/<p>/test/`. Les tests du binaire vont dans `packages/e2e`.
- Chaque couche se lance seule :
  - dans chaque paquet, `test:unit` = `bun test ./src` et, s'il y a lieu, `test:integration` = `bun test ./test`, chacun lancé par `tools/test-home.sh` ;
  - à la racine, `test:unit` et `test:integration` lancent `bun run --filter '*' <script>` ;
  - `test:e2e` = `bun run build && bun run --filter @umcp/e2e test`. Le paquet lit `UMCP_BIN`, ce qui permet de tester un binaire déjà construit. Il couvre le smoke test (`/health`, `umcp modules fs`, un appel MCP, l'index de `/ui/` avec sa feuille Tailwind) dans le mode de repli en groupe de process, chaque écran de l'UI embarquée lu en anglais sous happy-dom (section 11.7), et le téléchargement de node et uv par les runtimes gérés pour l'archive de la machine (section 8.4), qui demande le réseau ;
  - `test:e2e:cgroup` est à part, parce qu'il passe par `sudo systemd-run -p Delegate=yes` ;
  - `test:e2e:ram` est à part : il lit le PSS du MainPID, et le PSS partage les pages communes entre les process qui les mappent. D'autres binaires `umcp` lancés à côté feraient baisser la mesure, donc son job tourne seul ;
  - `test:e2e:oom` est à part aussi : il demande au manager `systemd --user` une unit transitoire avec `Restart=on-failure`, baisse le plafond de la feuille `gateway` à 256 Mio par `settings.gatewayMemoryMax`, pousse le Gateway au-delà, et constate l'OOM, la relance et l'absence d'OOM dans les sous-cgroups des serveurs (section 9.11) ;
  - `test:e2e:sandbox` est à part aussi : il lance un shell sous les directives de l'unit livrée, par une unit transitoire `systemd --user`, et constate qu'une écriture passe dans un `ReadWritePaths=` et échoue dans le home et sous `/run/user` (section 14.2) ;
  - `test:e2e:watchdog` est à part pour la même raison : il demande une unit transitoire `systemd --user` avec `WatchdogSec`, fige le Gateway par `SIGSTOP` et attend la relance par `SIGABRT` (section 14.2) ;
  - `test` lance le smoke test de `src`, rien de ce qui touche au manager `systemd` de l'utilisateur.
- En CI, chaque couche est un job.
- `bun test` exécute tous les fichiers dans un seul process : les faux s'injectent par la couche `platform`, jamais par `mock.module`.
- Les tests tournent sous un `HOME` temporaire. Bun lit `HOME` au démarrage, donc `tools/test-home.sh` le pose avant de lancer `bun`, et le preload `tools/check-test-home.ts` refuse un lancement qui ne passe pas par lui. Sans ça, un Gateway démarré par un test sans `XDG_DATA_HOME` balaie les paquets du Gateway installé.
- Le temps passe par `Platform` (`now()` et `setTimer()`), pas par `Date.now()` ni par des timers globaux. Le faux d'horloge ne bouge que par `advance(ms)`, qui déclenche dans l'ordre les timers dus. Les tests du backoff, du délai d'inactivité, de la sonde de vie, du battement de progression et de la vérification quotidienne des versions avancent ainsi le temps sans attendre.
- Les tests d'intégration de `gateway` utilisent un `XDG_CONFIG_HOME` (et `XDG_STATE_HOME`, `XDG_DATA_HOME`) temporaire, et un fournisseur de clé par fichier.

Tests imposés par d'autres sections, à ne pas oublier :

| Test | Couche | Section |
| --- | --- | --- |
| Client stdio sous Bun (spawn, crash détecté par `exited`, jamais par `EPIPE`) | intégration | 9.2 |
| Aucun Secret témoin dans la Config, le Coffre, l'état, le journal, `/health`, l'API | intégration | 10.5 |
| Le schéma de la Config a une description par champ et un défaut par option | unitaire | 6.9 |
| La Config d'exemple passe le schéma | unitaire | 6.10 |
| Profil inconnu : 404, et Claude Code ne rejoue pas | intégration | 7.2 |
| Plafond RAM au repos sur le binaire | e2e (CI) | 16.3 |
| Isolation cgroup et repli en groupe de process | e2e cgroup / e2e | 9.1 |
| `progressToken` dans les `tools/call` de Claude Code | e2e avec Claude Code (V0) | 5.5 |
| Confirmation d'un `drop-collection` sur `mongo-write` dans Claude Code | e2e avec Claude Code (V1.2) | 5.6 |

## 4. Stack et dépendances (livrable 3)

Source : [ADR 0002](adr/0002-typescript-sur-bun.md).

### 4.1 Langage et runtime

- **TypeScript sur Bun ≥ 1.4**, avec le SDK MCP v2 (`@modelcontextprotocol/server` et `/client`) sans surcouche, pour le Gateway comme pour le Serveur maison.
- **Les API Bun sont confinées dans `packages/platform`** : `Bun.serve`, `Bun.spawn` (avec `cgroup`), et les appels à `systemd-creds`. Tout le reste n'emploie que les API web (`Request`/`Response`, WebCrypto) et les modules `node:` communs aux deux runtimes. Il n'y a ni adaptateur Node ni job CI Node : si un bug Bun bloque, le passage à Node se limite à la couche (`@hono/node-server` remplace l'adaptateur HTTP).
- **Un seul binaire** `bun build --compile`, qui contient le Gateway, le Serveur maison et l'UI. Le Gateway relance ce binaire (`umcp modules <module>`) pour démarrer un Module ; les deux process partagent les pages du runtime.
- **Pas d'addon N-API** : sous `--compile`, un addon garde le chemin de la machine de build (oven-sh/bun#48126). Donc pas de SQLite chiffré : le Coffre est un fichier chiffré par WebCrypto (section 10). `bun:sqlite` n'est utilisé nulle part en V1, et `Bun.secrets` ne sert qu'en V1.1 sous macOS.
- **Risques acceptés** : le segfault HTTP oven-sh/bun#15281, que `Restart=` couvre (un redémarrage ne coûte qu'un appel aux Sessions) ; l'absence d'`EPIPE` sur `child.stdin` (oven-sh/bun#45882), que le superviseur contourne (section 9.2).

### 4.2 Workspaces

- Workspaces Bun, sans Nx ni Turborepo. Les paquets internes sont liés en `workspace:*`, et les tâches se lancent avec `bun run --filter`.
- `bunfig.toml` : `[install] linker = "isolated"` (pas de dépendance fantôme), `exact = true`, `minimumReleaseAge = 86400`, le plugin `bun-plugin-tailwind`, et les preloads de test `tools/check-bun-version.ts` et `tools/check-test-home.ts`.
- Aucune étape de build par paquet : chaque paquet exporte ses sources `src/*.ts`, et le seul artefact est le binaire.

### 4.3 Tests, front, lint, HTTP, validation

- **Tests** : `bun test` partout, UI comprise, avec happy-dom et Testing Library, sans vitest ni mode navigateur.
- **Front** : React, bundlé par Bun, sans Vite. Le serveur importe `index.html` ; en dev, `Bun.serve` le sert avec le rechargement à chaud ; en prod, `--compile` embarque le JS et le CSS (*full-stack executable*). Détail de l'UI : section 11.
- **Lint et format** : oxfmt fait le format (guillemets simples, sauf en CSS) et trie les imports. Il laisse de côté `docs/`, `examples/` et le YAML. oxlint fait tout le lint, en `--type-aware` : il trouve `tsrs-lint`, livré par `tsrs`, et s'en sert comme moteur des règles qui lisent les types. Sa catégorie `correctness` est active avec les plugins `typescript`, `react`, `jsx-a11y`, `import`, `oxc` et `unicorn` : elle couvre ce que couvrait le préréglage `recommended` de Biome, règles React et d'accessibilité comprises. S'y ajoutent les règles maison : le confinement de Bun (3.5), `no-explicit-any`, `no-console` (le logger est la seule sortie, section 13), `import/no-default-export`, `hono/client` dans `ui`, `umcp/no-mock-module`, plugin JS de `tools/lint/no-mock-module.ts`, et dans `ui` `umcp-ui/no-raw-text`, plugin JS de `tools/lint/no-raw-text.ts` (section 11.7). Les autres règles typées s'activent une à une : `no-floating-promises`, `no-misused-promises`, `await-thenable`, `switch-exhaustiveness-check` et celles du même genre, plus les `no-unsafe-*` qui attrapent l'`any` entré par `JSON.parse` ou un type tiers. Motif : sous Bun, un rejet non géré tue le process, donc le Gateway entier. `ban-ts-comment` interdit `@ts-ignore` et exige une description à `@ts-expect-error`. `bun run lint` lance `oxfmt --check`, puis oxlint avec `--deny-warnings`, donc un avertissement le fait échouer, puis `tools/check-lint-directives.ts`, qui refuse une suppression oxlint sans raison. La liste exacte des règles et leurs options sont celles de `.oxfmtrc.json` et `.oxlintrc.json`, que ce paragraphe ne recopie pas.
- **HTTP** : Hono. `/mcp` est servi par `createMcpHandler` de `@modelcontextprotocol/server`, monté tel quel avec `app.all`, sans adaptateur Hono. Le routage reste en `Request`/`Response` standard. `Bun.serve` est un adaptateur de quelques lignes dans `platform` : `routes` pour l'import HTML de l'UI, `fetch: app.fetch` pour tout le reste.
- **Validation** : zod 4.6.7, en une seule copie forcée par `overrides` à la racine. Le SDK v2 accepte `^4.2.0`.
- **Typage** : `tsrs`, le portage en Rust de `tsc` 7 par oxc. Il sert à `tsrs --noEmit`, qui vérifie les programmes tsconfig entiers, et fournit à oxlint son moteur typé.

### 4.4 Versions épinglées

Relevées le 2026-11-08 et le 2026-11-09. Toutes avaient plus d'un jour.

| Rôle | Paquet | Version |
| --- | --- | --- |
| Runtime | `bun` / `@types/bun` | 1.5.0 / 1.5.0 |
| SDK MCP | `@modelcontextprotocol/server`, `/client` | 2.4.0 |
| HTTP | `hono` | 4.13.17 |
| | `@hono/zod-validator` | 0.9.1 |
| | `@hono/zod-openapi` | 1.6.3 |
| Validation | `zod` | 4.6.7 |
| Config JSONC | `jsonc-parser` | 3.3.1 |
| Sauvegarde | `age-encryption` | 0.3.1 |
| UI | `react`, `react-dom` | 19.3.1 |
| | `@types/react`, `@types/react-dom` | 19.3.0 |
| État serveur | `@tanstack/react-query` | 5.107.1 |
| Routage du front | `wouter` | 3.13.0 |
| Styles | `tailwindcss` / `bun-plugin-tailwind` | 4.1.14 / 0.1.2 |
| Composants | `radix-ui` | 1.8.1 |
| | `shadcn` (CLI, en dev seulement) | 4.23.0 |
| Utilitaires | `class-variance-authority` / `clsx` / `tailwind-merge` / `tw-animate-css` | 0.7.1 / 2.1.1 / 3.7.0 / 1.4.0 |
| Icônes, toasts | `lucide-react` / `sonner` | 1.70.0 / 2.0.8 |
| Export OTLP | `@opentelemetry/api` / `resources` / `sdk-logs` / `sdk-trace` | 1.10.0 / 3.2.0 / 3.2.0 / 3.2.0 |
| | `@opentelemetry/exporter-logs-otlp-http` / `exporter-trace-otlp-http` | 0.303.0 / 0.303.0 |
| Types | `tsrs` | 7.1.0 |
| Lint et format | `oxfmt` | 0.83.0 |
| | `oxlint` | 1.98.0 |
| Tests de l'UI | `happy-dom`, `@happy-dom/global-registrator` | 21.0.4 |
| | `@testing-library/react` / `/dom` | 16.3.3 / 10.4.2 |

`bun-plugin-tailwind` n'a aucune dépendance : il embarque son propre compilateur Tailwind (4.1.14 pour la 0.1.2), qui produit les utilitaires du binaire. `tailwindcss` ne fournit que les feuilles que lit `@import "tailwindcss"` (thème, preflight). Il est donc épinglé à la version du compilateur du plugin, et c'est la doc de cette version qui fait foi pour les classes. `tools/tailwind-version.ts` compare les deux : un test unitaire et `tools/build.ts` échouent s'ils divergent. Monter Tailwind, c'est monter le plugin, puis aligner `tailwindcss`.

Les runtimes que le Gateway télécharge pour les Serveurs agrégés (node avec npm, uv) ont leurs versions et leurs SHA-256 fixés dans `packages/gateway/src/launch/runtimes.json`, à chaque release (section 8.4).

### 4.5 Où chaque version s'épingle

- **Bun** : `"packageManager": "bun@1.5.0"` dans le `package.json` racine, source unique. En CI, `oven-sh/setup-bun` lit ce champ. `bun build --compile` embarque le runtime du Bun qui compile, donc l'épingle de la CI fixe aussi celle du binaire. Un paquet de distribution peut retarder sur l'épingle (par exemple en 1.4.5 quand elle est passée en 1.5.0) : on installe la 1.5.0 avec le script officiel, dans `~/.bun`, et `/usr/local/bin/bun` pointe dessus. Le preload de test échoue si `Bun.version` diffère de l'épingle.
- **Paquets npm** : à l'exact dans `workspaces.catalog` du `package.json` racine ; les paquets du repo y renvoient par `catalog:`. L'`overrides` force zod.
- **`bun.lock`** est commité, et la CI installe avec `bun install --frozen-lockfile`.
- **Actions GitHub** : épinglées par SHA, avec la version en commentaire.

### 4.6 Montée de version

- Bun monte à la main, par une PR qui change `packageManager` et `@types/bun`. On évite les x.y.0.
- La porte est la CI habituelle : `bun test` complet, dont l'intégration du client stdio, plus le smoke test du binaire compilé. La même porte vaut pour une montée du SDK MCP, de node ou d'uv.

## 5. Sessions et protocole

Les passages marqués *Précision du spec* ne viennent d'aucun ticket : ils tirent la conséquence de deux décisions qui se croisent. Ils sont à relire avec le mainteneur.

### 5.1 Écoute, routes et authentification

- Le Gateway écoute sur **`127.0.0.1:7337`**, sauf si `--host <ip>` en décide autrement (réservé au conteneur, section 14.8). Le port vient du drapeau `--port` (7337 par défaut). Les clients visent `127.0.0.1`, jamais `localhost`, pour ne pas tenter `::1`. Un port occupé fait sortir le binaire en erreur.
- Un seul port sert toutes les routes :

  | Route | Rôle |
  | --- | --- |
  | `/mcp`, `/mcp/` | Le Profil par défaut, ou tout (section 7.2) |
  | `/mcp/<profil>` | Un Profil ; `all` expose tout |
  | `/api/*` | API d'admin (section 11.2) |
  | `/ui`, `/ui/*` | UI, routage *history* |
  | `/health` | État machine (section 9.8) |
  | `/` | Redirection vers `/ui/` |

- **Un middleware global** protège toutes les routes, `/health` compris : la garde `Host`/`Origin` (contre le DNS rebinding : `createMcpHandler` ne l'arme pas), puis le bearer. Seuls les assets de l'UI y échappent ; ce n'est que du code public, sans secret.
- **Le bearer est un Jeton** (section 10.7). Le Gateway compare l'empreinte SHA-256 du jeton reçu à celles du Coffre. Chaque requête porte ensuite le nom du Jeton, pour les logs et l'UI ; tous les Jetons voient la même chose.
- Une requête refusée (Jeton inconnu, `Host` ou `Origin` interdit) donne une ligne `warn` dans le journal.
- *Laissé à l'implémentation* : la liste exacte des `Host` et `Origin` admis, du moment qu'elle se limite au loopback sur le port d'écoute.

### 5.2 Relais vers les Serveurs agrégés

**Côté Sessions.**

- Le Gateway ne sert aux Sessions que la révision `2026-07-28`, sans état, que Claude Code négocie depuis 2.1.274. Un `initialize` `2025-11-25` reçoit HTTP 400 et l'erreur `-32022`, avec `data.supported: ["2026-07-28"]`, et le refus part au journal en `warn` (ADR 0005). Les Serveurs agrégés `2025-11-25` restent servis (C4, C6).
- Il annonce la capability `tools`, avec `listChanged: true`, et des `instructions` (section 7.4). Rien d'autre : ni resources, ni prompts, ni `resources.subscribe`.
- Une Session ne fait jamais naître ni mourir un process (C10).
- Un redémarrage du Gateway ne coûte qu'un appel : Claude Code rouvre son flux `subscriptions/listen` en ~1 s (observé dans le spike).

**Côté Serveurs agrégés.**

- **Un client du SDK par instance de Serveur agrégé**, partagé par toutes les Sessions. Les appels concurrents passent sans verrou ni file (C11). Un serveur qui sérialise lui-même, comme la REPL de heroku, se règle par son `callTimeout`.
- **Réémettre, ne jamais relayer brut** (C1) : chaque requête de Session repart par ce client, qui attribue ses propres ids, et la réponse revient par la pile d'appels de la requête d'origine.
- **Remapper les `progressToken`** (C2) : le token de la Session n'est jamais transmis au serveur. Le Gateway utilise celui du client SDK et réécrit chaque notification vers la Session d'origine, avec le token d'origine.
- **Traduire les annulations dans les deux sens** (C3) : d'une Session vers le serveur par l'`AbortSignal` du client ; d'un serveur vers la Session en traduisant l'id, sinon on ignore la notification.
- **Serveur `2025-11-25`** : l'`initialize` déclare `capabilities: {}` (ni `roots`, ni `sampling`, ni `elicitation`), avec le `clientInfo` du Gateway (C4). Une requête serveur → client reçue quand même obtient une erreur JSON-RPC, sans rien relayer (C5). Ses `notifications/message` vont au journal du Gateway et aux Erreurs d'exécution, jamais aux Sessions (C7).
- **Serveur `2026-07-28`** : le Gateway le sonde par `server/discover`, retombe sur `initialize` sinon, et garde la révision dans l'Instantané (C6). Le `_meta` de chaque requête porte le `logLevel` de la Session.
  - **Une sonde sans réponse relance le serveur.** Certains SDK anciens ne survivent pas à `server/discover` : ils se taisent ou sortent. Si aucune réponse n'arrive dans le délai de la sonde (section 9.4), ou si le process se termine pendant la sonde, le Gateway arrête cette instance et en lance une neuve à qui il envoie `initialize` sans sonder. Une relance par démarrage ; `startupTimeout` couvre les deux essais, et une entrée docker prend un autre nom de conteneur. Un serveur qui répond à la sonde, même par une erreur, ne donne lieu à aucune relance.
  - Une relance réussie ne laisse qu'une ligne au journal (`server.relaunched`, avec le serveur et la raison, `silence` ou `exit`), sans Problème. Si le second essai échoue, un seul crash est compté, avec le code de sortie et la fin de stderr du second process. Le Problème et la page du serveur disent alors « n'a pas répondu à `server/discover`, puis a échoué sur `initialize` : `<cause>` », ou « s'est arrêté sur `server/discover`, … ».
  - *Précision du spec* : sans `logLevel` de la Session, le Gateway demande `error`. Un serveur `2026-07-28` n'émet de `notifications/message` que pour une requête qui porte ce champ ; sans lui, les erreurs des Modules (section 12.3) n'atteindraient jamais l'UI.
  - *Précision du spec* : le `_meta` ne transmet que la capability `elicitation`, et seulement quand la Session qui appelle la déclare (section 5.6). Sans elle, le serveur ne reçoit aucune capability client. `roots` et `sampling` ne sont jamais transmis : un serveur qui en a besoin n'est pas partageable (C13).
- **La trace continue** (V1.3, section 13). Export allumé, le `_meta` de chaque `tools/call`, vers un serveur `2025-11-25` comme `2026-07-28`, porte un `traceparent` dont le parent est le span de l'appel, marqué échantillonné. Le `tracestate` de la Session part tel quel avec lui, seulement si la Session a donné un `traceparent` valide : sans lui, une nouvelle trace commence, et le W3C demande d'abandonner le `tracestate`. Un serveur qui ignore ces clés répond comme avant. Export éteint, le Gateway n'ajoute rien.
- **Un crash** fait perdre les appels en vol de toutes les Sessions : chacune reçoit une erreur, et le serveur repart selon la supervision (C12, section 9).

### 5.3 Nom exposé

- Le Gateway expose chaque tool sous un **Nom exposé** `<entrée>_<tool>` : `mongo_find`, `mongo-write_insert-many`, `heroku_list_apps`.
- **Séparateur `_`.** Un nom d'entrée n'en contient jamais (section 6.5), donc le premier `_` marque toujours la frontière. Côté client, `mcp__umcp__mongo_*` couvre `mongo` sans toucher `mongo-write`, ce qui sert aux règles de permission.
- **Routage par table, jamais par découpage.** Le Gateway tient, depuis les Instantanés, une table qui relie chaque Nom exposé à son entrée et à son nom d'origine. L'appel part vers le Serveur agrégé avec le nom d'origine.
- **Pas de double préfixe** : si le nom d'origine commence déjà par `<entrée>_`, le Gateway ne préfixe pas. L'entrée `fs` expose `fs_list_directory`, pas `fs_fs_list_directory`. La règle est générique, et se teste sur le nom **d'origine**, avant le remplacement de caractères.
- **Caractères** : dans la partie tool, tout caractère hors de `[A-Za-z0-9_-]` devient `_` (`admin.tools.list` → `<entrée>_admin_tools_list`). L'API Anthropic refuse le `.`.
- **Collision** : si deux tools d'une même entrée donnent le même Nom exposé, le Gateway lève un Problème et garde le premier dans l'ordre de l'Instantané.
- **Longueur** : Claude Code écarte un tool dont `mcp__<serveur>__<tool>` dépasse 128 caractères. Le Gateway compte sur le nom documenté `umcp` : il reste 117 caractères pour le Nom exposé. Au-delà, il lève un Problème qui nomme le tool et propose de raccourcir l'entrée, et il expose le tool tel quel, sans troncature.
- Le Gateway ne réécrit ni les descriptions ni les instructions des serveurs.
- Renommer une entrée renomme ses tools : les règles de permission du client (`mcp__umcp__<ancien>_*`) sont à reprendre. La doc de branchement le dit.

### 5.4 `list_changed`

- Le Gateway notifie `notifications/tools/list_changed` à toutes les Sessions dont le Profil expose un serveur touché (C8) : Instantané modifié, entrée ajoutée, retirée ou activée, Profil modifié (serveurs, masque ou Sélection), Profil par défaut changé.
- La notification part sur le flux `subscriptions/listen` de la Session.
- Le résultat côté Claude Code reste **au mieux**, pour trois limites connues : il n'écoute `list_changed` que si le serveur déclare `tools.listChanged: true` (anthropics/claude-code#66084) ; le schéma d'un tool déjà chargé reste figé (anthropics/claude-code#97369) ; l'écoute se perd après une coupure du flux `subscriptions/listen` ou un redémarrage du Gateway (anthropics/claude-code#102476).

### 5.5 Délai d'appel et battement de progression

- Le délai d'appel d'une entrée (`callTimeout`, 5 min par défaut) est celui du Gateway. Chaque `notifications/progress` du serveur le relance. À l'échéance, le Gateway envoie `notifications/cancelled` au serveur et renvoie une erreur à la Session, sans redémarrer le serveur (la sonde de vie prouve qu'il vit, section 9.4). Une annulation venue de la Session est relayée au serveur.
- Le client du SDK applique un délai par défaut à chaque requête (60 s en v1, à vérifier en v2) : le Gateway passe toujours le délai explicitement.
- **Battement** : Claude Code annule un appel HTTP qui reste 5 min sans réponse ni progression (`CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT`). Tant qu'un appel relayé attend sa réponse **et** que le serveur répond à la sonde de vie (section 9.4), le Gateway envoie toutes les 60 s une `notifications/progress` sur le `progressToken` de la Session, sans faire avancer `progress`. La vraie progression du serveur passe telle quelle.
- **À vérifier au V0** : Claude Code envoie-t-il un `progressToken` dans ses `tools/call` ? Si non, le battement tombe, et `docs/branchement.md` explique comment relever `CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT`.

### 5.6 Relais de l'elicitation (V1.2)

- `mongodb-mcp-server` exécute `drop-database`, `drop-collection`, `drop-index` et `delete-many` **sans confirmation** quand son client ne déclare pas l'elicitation. Le client de `mongo-write`, c'est le Gateway.
- En V1.2, pour les Serveurs agrégés `2026-07-28`, le Gateway relaie l'elicitation sans garder d'état : il transmet dans le `_meta` la capability `elicitation` de la Session, renvoie à la Session le résultat `inputRequired`, et la nouvelle requête, qui porte `inputResponses`, repasse par lui vers le même serveur. Les serveurs `2025-11-25` restent sans capability client, et leurs requêtes serveur → client reçoivent toujours une erreur JSON-RPC (C5).
  - *Précision du spec* : le client du Gateway rend le résultat `inputRequired` tel quel (`allowInputRequired`), sans le remplir lui-même. `inputResponses` et `requestState` de la Session repartent sans changement vers le serveur, `requestState` octet pour octet, sur un nouvel id de requête. Le retour va au même serveur parce que le tool porte la même route.
  - *Précision du spec* : un `inputRequired` qui revient pour une Session sans la capability `elicitation`, ou qui demande autre chose qu'une `elicitation/create` (roots, sampling), n'atteint jamais la Session : elle reçoit une erreur du Gateway (`server_failed`). La ligne `tool.call` porte `outcome: input_required` quand le résultat est relayé.
- **Refus côté Gateway.** Le Gateway ne voit jamais de demande de confirmation quand il ne déclare pas la capability : le serveur exécute directement. Il lui faut donc savoir d'avance quels tools refuser. Chaque entrée les liste dans `confirmTools` (section 6.3), sous le nom que leur donne le serveur (`drop-collection`, pas `mongo-write_drop-collection`). Le Gateway refuse un tool de cette liste dans deux cas : la Session ne déclare pas `elicitation` dans le `_meta` de sa requête, ou le serveur ne parle que `2025-11-25`, qui ne reçoit jamais de capability client. Dans le premier cas, le serveur n'est même pas lancé. Dans le second, le Gateway ne connaît la version qu'une fois le serveur lancé : un serveur endormi démarre, mais ne reçoit pas l'appel. La Session reçoit une erreur JSON-RPC `-32600` dont `data.errorCode` vaut `confirmation_required`, et la ligne `tool.call` porte `outcome: confirmation_refused`, en `info`, puisque la cause tient à l'appelant ou à la Config. Une Session qui déclare `elicitation`, face à un serveur `2026-07-28`, voit la confirmation comme avant.
  - *Précision du spec* : la liste se tient à la main, et un tool oublié passe sans confirmation. Elle marche quelle que soit la version du serveur, ce que ne ferait pas une capability `elicitation` déclarée d'office à tout serveur `2026-07-28`. Elle se change à chaud, sans relancer le serveur (section 6.8).
- Test d'intégration (`server-protocol.test.ts`, serveur de test `relay-server.ts`) : un client qui déclare l'elicitation reçoit la confirmation et sa réponse atteint le serveur ; un client qui ne la déclare pas ne la voit jamais. Pour un tool de `confirmTools`, un client sans elicitation reçoit le refus du Gateway et le serveur ne voit pas l'appel ; le même client appelle les autres tools sans changement ; un serveur `2025-11-25` refuse même à un client qui déclare l'elicitation.
- Test (e2e avec Claude Code) : un `drop-collection` sur `mongo-write`, via le Gateway, déclenche la confirmation dans Claude Code.
- **Condition de réactivation de `delete`.** Le test vert ne suffit pas. La confirmation n'existe que si la Session déclare `elicitation` dans le `_meta` de sa requête et que le serveur négocie `2026-07-28`. Dans tous les autres cas, le Gateway n'envoie aucune capability client (son `Client` déclare `capabilities: {}`), et `mongodb-mcp-server` prend cette absence pour un accord : la collection part sans confirmation. Une seule Session suffit, sur le Gateway partagé : un script Agent SDK, un client HTTP `2025-11-25`, ou un client qui omet la capability. On ne retire donc `delete` des `MDB_MCP_DISABLED_TOOLS` de `mongo-write` que si les deux conditions tiennent : `mongo-write` négocie `2026-07-28`, et toutes les Sessions des Profils qui l'exposent déclarent l'elicitation. Le Gateway ne vérifie ni l'une ni l'autre. Sinon, `delete` reste coupé, jusqu'à ce que le Gateway refuse lui-même, pour une Session sans `elicitation`, les tools qui demandent une confirmation. Ce refus existe désormais, et `delete` revient sur `mongo-write` : son entrée liste dans `confirmTools` les quatre tools ci-dessus (section 6.10), et la 3.4.0 négocie `2026-07-28` en stdio. La recette V1.2 (section 15.4) le vérifie avec Claude Code.

## 6. La Config (livrable 4)

### 6.1 Fichier

- **JSONC**, lu et écrit avec `jsonc-parser`. Les virgules finales sont acceptées en lecture ; le Gateway n'en écrit jamais. (`Bun.JSONC` ne sait que lire, et perd les commentaires.)
- **Chemin fixe** : `$XDG_CONFIG_HOME/universal-mcp/config.jsonc`, ou `~/.config/universal-mcp/config.jsonc` si la variable manque. Pas de drapeau `--config` en V1.
- **Fichier absent** : le Gateway crée `{ "$schema": "./config.schema.json", "mcpServers": {} }`.
- **La Config fait foi pour tout**, sauf pour les valeurs des Secrets (qu'elle nomme seulement) et pour les réglages de démarrage (le port, `--log-payloads`), passés en drapeaux au binaire. L'UI ne fait que modifier ce fichier et n'en garde aucune copie. L'état d'exécution (Instantanés, état des serveurs) vit sous `$XDG_STATE_HOME` et se reconstruit.

### 6.2 Premier niveau

Toutes les clés sont facultatives.

```jsonc
{
  "$schema": "./config.schema.json",
  "settings": { "idleTimeout": "10m", "openapi": false, "logLevel": "info", "gatewayMemoryMax": "1G", "otel": { "endpoint": "http://127.0.0.1:4318" } },
  "defaultProfile": { "name": "dev", "enabled": false },
  "profiles": { "dev": ["mongo", "mongo-write", "heroku"] },
  "defaultVersions": { "npm": { "mongodb-mcp-server": "3.4.0" }, "pypi": {} },
  "mcpServers": { }
}
```

- **`settings`** : réglages globaux rechargés à chaud, que vise `PATCH /api/settings`. En V1 :
  - `idleTimeout` : 10 min par défaut, ou `"never"` (section 9.6) ;
  - `openapi` : `false` par défaut (section 11.2) ;
  - `gatewayMemoryMax` : le plafond mémoire du Gateway lui-même, `1G` par défaut et `256M` au moins, avec la syntaxe du `memoryMax` d'une entrée (section 9.11) ;
  - `logLevel` : `error`, `warn`, `info` ou `debug`, `info` par défaut (section 13) ;
  - `otel` (V1.3) : `{ "endpoint": "<URL>", "headers": { "<nom>": "<valeur>" } }`. `endpoint` est l'adresse de base d'un Collecteur qui parle OTLP/HTTP (`http` ou `https`), et le Gateway poste les logs sur `<endpoint>/v1/logs` et les spans sur `<endpoint>/v1/traces`. `headers`, facultatif, ajoute des en-têtes HTTP à chaque envoi, de logs comme de spans, pour un Collecteur protégé ou un service hébergé. Chaque valeur est soit en clair, soit une référence **entière** à un Secret (section 10.2). `otel` absent par défaut : rien ne part (section 13). Une valeur invalide (nom ou valeur d'en-tête compris) écarte tout `otel` avec son Problème, comme les autres réglages.
- **`defaultProfile`** : `{ name, enabled }`. L'objet garde le nom quand l'interrupteur est coupé. Clé absente : pas de Profil par défaut. Un `name` inconnu lève un Problème, et `/mcp` expose tout. `all` est accepté.
- **`profiles`** : `{ <nom>: [<serveur>…] }`, ou `{ <nom>: { servers: [<serveur>…], hide: [<Nom exposé>…], only: { <serveur>: [<Nom exposé>…] }, instructions: "…" } }` quand le Profil masque des tools, n'en garde que certains d'un serveur (section 7.1) ou porte ses propres instructions (section 7.4). Les deux formes sont valides. `hide`, `only` et `instructions` sont facultatifs, et l'API écrit la forme liste tant que le Profil ne masque rien, ne sélectionne rien et n'a pas d'instructions.
- **`defaultVersions`** : les Versions par défaut, imbriquées par registre (`npm`, `pypi`, `docker`), car un même nom peut exister sur plusieurs. Versions exactes seulement : pour `docker`, la clé est `image:tag` et la valeur le digest (`"mcp/grafana:latest": "sha256:…"`). Le Gateway y écrit à la première résolution de `latest`, et l'UI quand une mise à jour est acceptée (section 8.2).
- **`mcpServers`** : les entrées (section 6.3).

### 6.3 Entrée

- **Le format `mcpServers`** (`command`, `args`, `env`), plus des options à plat : `idleTimeout`, `startupTimeout`, `callTimeout`, `memoryMax`, `confirmTools`, `disabled`. Claude Code accepte ces clés sans avertissement ; une entrée de la Config se recolle donc chez lui (`claude mcp add-json` les supprime sans rien dire).
- **`env`** : `Record<string, string | Record<string, string>>`. Une valeur objet est **plate**, et le Gateway la sérialise en JSON au lancement. Cas d'usage : `MDB_MCP_CONNECTION_STRINGS`, une seule variable qui contient `{nom: uri}`, avec un Secret par connexion. mongodb-mcp-server 3.4.0 la lit ; la 3.2.2 l'ignore et ne connaît qu'une connexion, par `MDB_MCP_CONNECTION_STRING`. Chaque valeur, à plat ou dans un objet, est soit en clair, soit une référence `${secret:<nom>}` **entière** (section 10.2).
- **`"type": "stdio"`** est accepté et ignoré. `"http"` et `"sse"` sont des erreurs d'entrée : le Gateway n'agrège que du stdio.
- **Clés connues de Claude Code** (`timeout`, `alwaysLoad`, `bareElicitationCapability`) : acceptées et ignorées, sans Problème.
- **`confirmTools`** : la liste des tools, sous le nom que leur donne le serveur, que le Gateway refuse quand la confirmation ne peut pas être demandée (section 5.6). Un doublon écrit à la main est retiré ; une valeur qui n'est pas une liste de noms non vides rend l'entrée invalide.
- **Entrée désactivée** : `"disabled": true`. Clé absente : activée. Pour réactiver, `PATCH /api/servers/:name` supprime la clé, il n'écrit pas `false`. Claude Code ignore cette clé : recollée chez lui, l'entrée serait lancée.

### 6.4 Durées, mémoire et valeurs par défaut

- **Durées** : un nombre et une unité (`ms`, `s`, `m`, `h`) : `"60s"`, `"5m"`, `"90m"`. Composés (`"1h30m"`) et nombres nus refusés. `idleTimeout` accepte aussi `"never"`.
- **`memoryMax`** : syntaxe systemd, en base 1024 (`"512M"`, `"1G"`), recopiée dans `memory.max`.
- **Défauts** : `idleTimeout` reprend `settings.idleTimeout` ; `startupTimeout` 60 s ; `callTimeout` 5 min ; `memoryMax` sans défaut (pas de limite) ; `confirmTools` vide.
- **La Config ne contient que les écarts.** L'UI affiche toutes les options avec leur défaut, mais n'écrit que celles qu'on a modifiées. Une entrée suit donc un changement de défaut apporté par une release.

### 6.5 Noms

- **Entrées et Profils** : `^[a-z0-9][a-z0-9-]{0,31}$`. Le nom d'un Profil est un segment d'URL, celui d'une entrée le préfixe de ses tools ; sans `_`, le namespacing reste sans ambiguïté. `all` est réservé aux Profils.
- **Secrets** : `^[A-Za-z0-9][A-Za-z0-9_./-]{0,127}$`. L'UI propose `<serveur>/<VAR>` ; Mongo nomme les siens par connexion (`mongo/main`).
- **Jetons** : *Précision du spec* : la règle des entrées (`^[a-z0-9][a-z0-9-]{0,31}$`), qui couvre les noms prévus (`claude-code`, `codex`, `ci`, `navigateur`).
- Un nom collé hors règle est refusé en 422, et l'UI propose une version corrigée.

### 6.6 Validation : le plus petit périmètre possible

- **Erreur de fichier**, qui laisse en service la dernière config valide, en mémoire : JSONC illisible, racine qui n'est pas un objet, `mcpServers` qui n'est pas un objet, Profil nommé `all`. Une alerte est levée dans l'UI, `/health` et le journal, avec la ligne et la colonne.
- **Clé inconnue**, à tous les niveaux : ignorée, avec un Problème « clé inconnue ». Une Config d'une version plus récente ne rend donc pas un binaire plus ancien inutilisable.
- **Le reste est écarté au plus petit niveau, avec un Problème** :
  - un réglage de `settings` invalide prend sa valeur par défaut ;
  - un Profil invalide (nom hors règle, valeur qui n'est ni une liste ni un objet `servers` / `hide` / `only` bien formé) est écarté seul ;
  - un doublon dans `servers`, `hide` ou une liste de `only` écrit à la main est dédoublonné (l'API, elle, répond 422) ;
  - une clé inconnue dans un Profil en objet est ignorée, avec un Problème « clé inconnue » ;
  - le champ `instructions` d'un Profil écrit à la main qui n'est pas une chaîne écarte le Profil, comme un `hide` mal formé ; au-delà de 4 096 caractères il est tronqué, avec le Problème `instructions_truncated` (section 7.4). L'API, elle, répond 422 au-delà de 4 096 pour un texte nouveau (section 7.4) ;
  - un `defaultProfile` mal formé est traité comme absent ;
  - une version non exacte dans `defaultVersions` fait écarter sa ligne, et le paquet sera résolu de nouveau ;
  - une entrée invalide est écartée seule et passe à l'état `invalid` ; tout le reste s'applique.
- **Erreurs d'entrée** propres au lancement (section 8) : version `@^3` ou `@next`, `${secret:…}` dans `command` ou `args`, `${VAR}` sans `secret:` dans `env`, `type` `http` ou `sse`.

### 6.7 Écriture par l'UI

- **L'UI envoie une opération, jamais un fichier complet** : ajouter, modifier, retirer, activer ou désactiver une entrée ; créer, modifier ou supprimer un Profil ; régler le Profil par défaut ; modifier un réglage ; accepter une mise à jour de version.
- **Le Gateway l'applique sur le fichier tel qu'il est sur disque** : il relit le fichier, valide le résultat, puis l'écrit d'un coup (fichier temporaire dans le même dossier, `rename`, mode `0600`).
- **Écritures feuille par feuille** : un `PUT` compare l'ancienne et la nouvelle valeur et applique un `modify()` de `jsonc-parser` par feuille modifiée. Les commentaires survivent, sauf sur les feuilles réellement changées. Supprimer une entrée emporte le commentaire placé juste avant : c'est accepté.
- **Conflit par entrée** : la lecture d'une entrée ou d'un Profil renvoie son empreinte en `ETag` ; l'écriture la renvoie en `If-Match`. Si l'entrée a changé sur disque, la réponse est **412**, et l'UI recharge l'entrée. Pas de fusion automatique. Tant que l'UI et une édition à la main ne touchent pas la même entrée, il n'y a pas de conflit.
- **Empreinte** : SHA-256 tronqué de la **forme canonique** (valeur parsée, clés triées). Un reformatage ou un commentaire modifié à la main ne provoque pas de 412.
- **Une opération qui produirait une entrée invalide est refusée en 422**, avec le chemin et le message de chaque erreur. L'UI n'écrit donc jamais d'entrée invalide ; une entrée `invalid` ne vient que d'une édition à la main.
- *Laissé à l'implémentation* : l'empreinte de `defaultVersions` (une mise à jour acceptée n'est pas une édition concurrente au sens de l'UI ; un `If-Match` par paquet n'est pas exigé).

### 6.8 Rechargement à chaud

- Le Gateway surveille le **dossier** de la Config (les éditeurs enregistrent souvent par `rename`) et regroupe les écritures rapprochées sur ~200 ms. Les écritures de l'UI passent par le même chemin.
- **Application d'un changement valide, entrée par entrée** :

  | Changement | Effet |
  | --- | --- |
  | Entrée ajoutée | Découverte immédiate en tâche de fond (section 9.6), puis lancée au premier appel |
  | Entrée modifiée (`command`, `args`, `env` hors valeurs de Secrets, version suivie) | Découverte immédiate ; l'instance en cours se vide (section 9.5) ; les nouveaux appels vont à une nouvelle instance |
  | Secret référencé remplacé | Pas de Découverte ; l'instance en cours se vide ; le prochain appel lance une nouvelle instance |
  | Entrée retirée ou désactivée | L'instance se vide, sans nouvelle instance ; un nouvel appel reçoit « tool inconnu » |
  | Entrée inchangée | Rien |
  | Options du Gateway seules (`idleTimeout`, `callTimeout`…), Profils, Profil par défaut, `settings` | Appliqués sans rien redémarrer |

  Ensuite, le Gateway notifie `list_changed` (section 5.4), puis fait le ménage du magasin (section 8.4).
- **Démarrage avec un fichier illisible** : le Gateway démarre quand même, sans aucun Serveur agrégé, avec l'UI, `/health` et l'alerte. Il ne plante pas, ce qui évite une boucle de `Restart=`.
- *Précision du spec* : une modification des seules options du Gateway (délais, `memoryMax`, `confirmTools`) n'est pas une « entrée modifiée » au sens du tableau. Les délais et `confirmTools` s'appliquent aux appels suivants ; `memoryMax` s'applique au prochain démarrage du serveur.

### 6.9 Schéma

- **Le schéma zod de `@umcp/contracts` est la seule source.** Chaque champ porte une description dans `.meta()`, et chaque option facultative déclare sa valeur par défaut. Le formulaire de l'UI, le JSON Schema et l'OpenAPI en tirent leurs textes.
- **Test unitaire** : il parcourt le schéma et échoue si un champ n'a pas de description, ou si une option facultative n'a pas de défaut déclaré (`memoryMax` mis à part).
- **JSON Schema pour l'éditeur** : à chaque démarrage, le Gateway écrit `config.schema.json` (par `z.toJSONSchema`) à côté de la Config, que `"$schema": "./config.schema.json"` vise. Il marche hors ligne et suit la version du binaire.

### 6.10 Config d'exemple

C'est la Config d'exemple de la V1. Elle couvre deux serveurs tiers et le Serveur maison et montre chaque cas : Version par défaut partagée, épingle `-p`, objet dans `env`, entrée désactivée, `node` sur un clone, docker avec memoryMax en -m, image docker qui suit sa Version par défaut, auto-référence du binaire. Les URL sont des marqueurs. Elle vit dans `examples/config.jsonc`, et un test la valide contre le schéma.

```jsonc
{
  "$schema": "./config.schema.json",

  // Réglages rechargés à chaud. Absents, ils prennent leur valeur par défaut :
  // "settings": { "idleTimeout": "10m", "openapi": false, "logLevel": "info", "gatewayMemoryMax": "1G" },

  "profiles": {
    "dev": ["mongo", "mongo-write", "heroku"],
    "observability": ["coolify", "grafana"],

    // Un Profil en objet peut masquer des tools (noms exposés, préfixe compris).
    // Il disparaît de tools/list et un appel est refusé comme celui d'un tool inconnu.
    // /mcp/all ignore les masques.
    "mongo-prudent": {
      "servers": ["mongo", "mongo-write"],
      "hide": ["mongo-write_create"]
    },

    // `only` est l'inverse : pour un serveur, les seuls tools que le Profil expose.
    // Ceux que le serveur ajoutera plus tard restent dehors. /mcp/all ignore `only`.
    "coolify-lecture": {
      "servers": ["coolify", "grafana"],
      "hide": ["grafana_create_annotation"],
      "only": { "coolify": ["coolify_list_applications", "coolify_get_application"] }
    }
  },

  // Écrit par le Gateway à la première installation, puis mis à jour depuis l'UI.
  "defaultVersions": {
    "npm": { "mongodb-mcp-server": "3.4.0" },
    "docker": { "mcp/fetch:latest": "sha256:1a7a0996a565a0b8ca5c41b42830d4e5f334d33f851596bbd9debb2beedb22d3" }
  },

  "mcpServers": {
    // Lecture seule sur les 4 clusters.
    "mongo": {
      "command": "npx",
      "args": ["-y", "mongodb-mcp-server"],
      "callTimeout": "15m", // les aggregate dépassent les 5 min par défaut
      "env": {
        "MDB_MCP_READ_ONLY": "true",
        "MDB_MCP_DISABLED_TOOLS": "connect",
        "MDB_MCP_CONNECTION_STRINGS": {
          "main": "${secret:mongo/main}",
          "staging": "${secret:mongo/staging}",
          "analytics": "${secret:mongo/analytics}",
          "archive": "${secret:mongo/archive}"
        }
      }
    },

    // Écriture seulement. Aucune connexion ouverte en écriture au départ.
    // Les tools qui suppriment demandent une confirmation : le Gateway les refuse
    // à une Session qui ne déclare pas l'elicitation (confirmTools).
    "mongo-write": {
      "disabled": true,
      "command": "npx",
      "args": ["-y", "mongodb-mcp-server"],
      "env": {
        "MDB_MCP_READ_ONLY": "false",
        "MDB_MCP_DISABLED_TOOLS": "connect,read,list-databases,list-collections,collection-indexes,collection-schema,collection-storage-size,db-stats,explain,mongodb-logs,atlas-local-create-deployment,atlas-local-delete-deployment",
        "MDB_MCP_CONNECTION_STRINGS": {}
      },
      "confirmTools": ["drop-database", "drop-collection", "drop-index", "delete-many"]
    },

    // Le CLI heroku >= 11 est épinglé dans l'entrée (le 10.17 du poste n'a pas `repl`).
    "heroku": {
      "command": "npx",
      "args": ["-y", "-p", "@heroku/mcp-server@1.2.13", "-p", "heroku@11.12.1", "heroku-mcp-server"],
      "env": { "HEROKU_API_KEY": "${secret:heroku/HEROKU_API_KEY}" }
    },

    // Clone local en 4.3.1 : npm n'a que la 4.1.1, en retard sur l'API coolify.
    "coolify": {
      "command": "node",
      "args": ["${HOME}/.local/share/coolify-mcp-server/build/index.js"],
      "env": {
        "COOLIFY_BASE_URL": "https://coolify.example.net",
        "COOLIFY_TOKEN": "${secret:coolify/COOLIFY_TOKEN}"
      }
    },

    // docker : le Gateway passe memoryMax à docker en -m (dockerd applique la limite),
    // et un -m écrit dans args serait ignoré. L'image est épinglée par digest, donc
    // lancée telle quelle, sans suivre defaultVersions.docker.
    "grafana": {
      "command": "docker",
      "memoryMax": "256M",
      "args": [
        "run", "-i", "--rm",
        "-e", "GRAFANA_URL", "-e", "GRAFANA_API_KEY",
        "mcp/grafana@sha256:9362bcf6aa0e44e61f645b905cec03fb346a946a34a4dafecd7f3e28d3724014",
        "-t", "stdio"
      ],
      "env": {
        "GRAFANA_URL": "https://grafana.example.net",
        "GRAFANA_API_KEY": "${secret:grafana/GRAFANA_API_KEY}"
      }
    },

    // Image sans digest : elle suit la Version par défaut de mcp/fetch:latest, notée
    // dans defaultVersions.docker. Le Gateway lance mcp/fetch@<digest> et ne
    // change de digest que sur une mise à jour acceptée dans l'UI (8.2).
    "fetch": {
      "command": "docker",
      "args": ["run", "-i", "--rm", "mcp/fetch"]
    },

    // Serveur maison : le binaire du Gateway se relance lui-même, un Module par entrée.
    "fs": {
      "command": "umcp",
      "args": ["modules", "fs"],
      "env": {
        "FS_BASE_URL": "https://fs.example.net",
        "FS_API_KEY": "${secret:fs/FS_API_KEY}"
      }
    }
  }
}
```

Notes sur l'exemple :

- **`mongo` et `mongo-write`** sont deux Serveurs agrégés du même paquet, qui partagent sa Version par défaut. `mongo` porte les quatre connexions en lecture seule et coupe `connect` (et donc `disconnect`) par l'option native du serveur. `mongo-write` n'expose que les tools d'écriture (`create`, `update`, `delete`) et `list-connections`, pour que la Session voie quelles connexions acceptent l'écriture. **Ouvrir une connexion en écriture**, c'est ajouter sa ligne `${secret:mongo/<nom>}` dans `mongo-write` et réactiver l'entrée ; la refermer, c'est la retirer. Aucun Profil ne filtre par cluster.
- **`MDB_MCP_DISABLED_TOOLS` de `mongo-write`** : il n'existe pas de catégorie « metadata sauf `list-connections` », d'où la liste nommée. Vérifiée au V0 contre la 3.2.2 : `atlas-local-create-deployment` passait au travers, d'où son nom en fin de liste. Avec `delete` réactivé, `atlas-local-delete-deployment` revient aussi, et la 3.4.0 ne le fait pas confirmer : il est coupé par son nom.
- **`confirmTools` de `mongo-write`** : les quatre tools `delete` que la 3.4.0 fait confirmer par défaut (`MDB_MCP_CONFIRMATION_REQUIRED_TOOLS`). Le Gateway les refuse à une Session sans `elicitation` (section 5.6). `aggregate` avec `$out` ou `$merge` demande aussi une confirmation, mais `mongo-write` coupe la catégorie `read`, donc ce tool n'y est pas exposé. Un tool que la 3.4.0 ajouterait à sa liste par défaut est à recopier ici à la main.
- **`coolify`** : `"command": "node"` prend le node géré par le Gateway (section 8.1). `${HOME}` est expansé depuis l'env transmis (section 8.6).
- **`grafana`** : `mcp/grafana` ne publie pas de label de version, d'où l'épingle par digest (révision `76ed7db`, image du 2026-07-08). docker reçoit `GRAFANA_URL` et `GRAFANA_API_KEY` par `-e VAR` sans valeur, depuis l'env que le Gateway lui donne.
- **`fetch`** suit la Version par défaut de `mcp/fetch:latest`. Le digest noté est celui du tag au 2026-11-29 : une Config sans cette ligne le ferait résoudre par le Gateway au premier lancement, puis écrire (section 8.2). Aucun Secret, aucun Profil : on l'atteint par `/mcp`.
- **`fs`** et **`react-render-profile`** ne sont dans aucun Profil projet : on les atteint par `/mcp` ou `/mcp/all`. *Précision du spec* : react-render-profile, Serveur partageable relevé par la carte, n'a pas d'entrée dans l'exemple ; il s'ajoute à la bascule comme les autres.
- **Pas de Profil par défaut** : `/mcp` expose tout. Avec tool search, un tool coûte 10 à 15 tokens de contexte.

## 7. Profils

### 7.1 Composition

- Un Profil est un **ensemble de noms de Serveurs agrégés**, et peut masquer des tools (voir plus bas). Pas d'exclusion de serveur, pas de tags, pas de motifs. L'ordre n'y compte pas, et un nom en double est refusé par l'API (422), dans `servers` comme dans `hide`.
- Un nouveau Serveur agrégé ne rejoint que `all`, et `/mcp` tant qu'aucun Profil par défaut n'est actif.
- Chaque Module du Serveur maison est une entrée, donc s'ajoute à un Profil comme n'importe quel serveur.
- **Masque de tools.** Un Profil écrit en objet porte `hide`, la liste des Noms exposés (préfixe de l'entrée compris, `mongo-write_drop-collection`) qu'il cache :

  ```jsonc
  "profiles": {
    "lecture": ["mongo", "heroku"],
    "mongo-sur": { "servers": ["mongo", "mongo-write"], "hide": ["mongo-write_drop-collection"] }
  }
  ```

  - Un tool masqué disparaît du `tools/list` du Profil. `tools/call` sur ce tool renvoie la même erreur qu'un tool inconnu : le masque retire la route de la table du Profil, il ne la refuse pas en plus.
  - `/mcp/all` ignore tous les masques. `/mcp` applique celui du Profil par défaut quand il est actif.
  - `PUT /api/profiles/:name` accepte `hide` (facultatif ; absent, le Profil ne masque plus rien, puisque le `PUT` remplace le Profil). L'`ETag` couvre le masque.
  - `PUT /api/profiles/:name` accepte aussi `instructions` (section 7.4) ; absent, le Profil n'en a plus.
  - Un nom masqué qu'aucun Instantané ne connaît lève un Problème sur le Profil (section 11.1), sans l'écarter : le masque s'applique dès que le tool apparaît. Retirer une entrée retire aussi les masques de ses tools.
  - Changer un masque notifie `list_changed` aux Sessions du Profil (section 5.4).
  - Pas de masque par option de l'entrée, ni de motif : un nom exact par ligne. Pour un serveur qui a une option native, elle reste plus sûre (le tool n'est jamais exposé au Gateway).
- **Sélection de tools.** Un Profil en objet porte `only`, qui associe à un serveur membre la liste des seuls Noms exposés qu'il en garde (préfixe compris). C'est l'inverse du Masque : le Masque cache quelques tools et laisse passer le reste, la Sélection laisse passer quelques tools et cache le reste.

  ```jsonc
  "profiles": {
    "coolify-lecture": {
      "servers": ["coolify", "grafana"],
      "hide": ["grafana_create_annotation"],
      "only": { "coolify": ["coolify_list_applications", "coolify_get_application"] }
    }
  }
  ```

  - Pour un serveur en Sélection, le `tools/list` du Profil ne contient que les tools retenus. `tools/call` sur un autre tool du serveur renvoie la même erreur qu'un tool inconnu (la route n'est pas dans la table du Profil). Un tool que le serveur ajoute plus tard reste hors du Profil, tant qu'on ne l'ajoute pas à la liste. Une liste vide ne laisse passer aucun tool du serveur.
  - Des Noms exposés exacts, sans motif, comme pour le Masque. Un nom retenu doit commencer par `<serveur>_`, sinon il ne correspond à aucun tool du serveur.
  - **Un serveur présent dans `only` est en Sélection, et ses lignes de `hide` ne s'appliquent pas.** Le Masque des autres serveurs reste en vigueur. Un Profil écrit à la main qui masque et sélectionne sur le même serveur lève un Problème `profile_hide_and_only` (section 11.1), et la Sélection s'applique. L'API refuse en 422 toute nouvelle ligne de `hide` sur un serveur en Sélection. Une ligne que le Profil tient déjà se réécrit telle quelle, puisque la page renvoie le Profil entier à chaque enregistrement.
  - `/mcp/all` ignore toutes les Sélections. `/mcp` applique celles du Profil par défaut quand il est actif.
  - `PUT /api/profiles/:name` accepte `only` (facultatif ; absent, le Profil ne sélectionne plus rien). `GET` le renvoie toujours (`{}` sans Sélection), et l'`ETag` le couvre. Réponse 422 pour un nom en double dans une liste, pour une clé qui ne nomme pas un serveur de `servers`, et pour une nouvelle ligne de `hide` sur un serveur en Sélection (une ligne que le Profil tient déjà passe). Le `POST` ne le prend pas : un Profil reçoit sa Sélection par `PUT`.
  - Un nom retenu qu'aucun Instantané ne connaît comme tool de ce serveur lève un Problème `profile_unknown_selected_tool` sur le Profil (section 11.1), sans l'écarter : la Sélection s'applique dès que le tool apparaît.
  - Retirer un serveur d'un Profil retire sa Sélection : une clé de `only` qui n'est pas un membre est ignorée au service, et l'API refuse de l'écrire. Retirer l'entrée de la Config retire aussi sa Sélection de tous les Profils.
  - Changer une Sélection notifie `list_changed` aux Sessions du Profil (section 5.4).
- Profils livrés dans l'exemple : `dev` (`mongo`, `mongo-write`, `heroku`), `observability` (`coolify`, `grafana`) et `mongo-prudent` (`mongo`, `mongo-write`, avec un masque sur `mongo-write_create`), et `coolify-lecture` (`coolify`, `grafana`, avec une Sélection sur `coolify` et un masque sur `grafana_create_annotation`).

### 7.2 Routes

- `/mcp/<profil>` sert ce Profil. `/mcp/all` expose toujours tous les Serveurs agrégés ; le nom `all` est interdit aux Profils de l'utilisateur.
- `/mcp` et `/mcp/` servent le Profil par défaut s'il est défini et actif, sinon tout.
- **Profil inconnu : HTTP 404**, avec un message qui nomme le Profil demandé et liste les Profils existants. Pas de repli sur le défaut ni sur `all`, pas de connexion vide.
- **À vérifier par le test d'intégration** : Claude Code lit un 404 comme « session inconnue », puis ré-initialise et rejoue l'appel. Sur la première requête de la Session, ce 404 doit produire un simple échec.

### 7.3 Profil par défaut

- Réglé côté Gateway par `defaultProfile` (`{ name, enabled }`), modifiable dans l'UI par `PUT /api/default-profile`. L'entrée user de Claude Code vise toujours `/mcp` et ne change jamais.
- La Config d'exemple n'en définit pas.

### 7.4 Instructions

- Le Gateway assemble le champ `instructions` d'un Profil depuis les Instantanés de ses Serveurs agrégés, dans l'ordre des entrées de la Config. Chaque bloc commence par l'en-tête `## <entrée> (tools préfixés <entrée>_)`.
- **Au-delà de 4 096 caractères** (ce que Claude Code charge), le Gateway lève un Problème sur le Profil et tronque lui-même : il laisse tomber les derniers blocs entiers et finit par une ligne qui signale la coupe.
- Un Profil en objet peut porter son propre champ `instructions` (une chaîne), écrit par `PUT /api/profiles/:name`. Quand il est présent, l'`initialize` du Profil le renvoie tel quel : il remplace tout le texte assemblé. Sans lui, le texte assemblé reste. `/mcp/all` n'a pas de champ propre et garde toujours le texte assemblé.
- **Au-delà de 4 096 caractères**, l'API répond 422 pour un texte nouveau. La limite ne vaut que pour un texte nouveau : une valeur identique aux `instructions` déjà stockées passe, de sorte qu'un texte lu dans la Config (ou rendu par un `GET`) se réécrit tel quel. Écrit à la main, le champ est tronqué par le Gateway, qui finit par une ligne signalant la coupe et lève le même Problème `instructions_truncated` que pour le texte assemblé.
- Le `POST /api/profiles` ne prend pas `instructions` : un Profil les reçoit par `PUT`. L'`ETag` les couvre.

### 7.5 Références cassées et Profil vide

- Un Profil qui cite une entrée absente lève un **Problème**, et reste servi avec les serveurs trouvés.
- Une entrée désactivée ou En échec ne crée aucun Problème sur le Profil : elle ne fournit simplement aucun tool.
- Supprimer un Serveur agrégé depuis l'UI le retire des Profils qui le citent, dans la même opération. La confirmation liste ces Profils et prévient quand l'un d'eux se retrouve vide.
- Un Profil vide est valide et servi, sans Problème.

### 7.6 Choix du Profil côté client

Trois mécanismes, sans code propre dans le Gateway : chacun aboutit à une requête sur `/mcp/<profil>`.

- **V1, documenté dans `docs/branchement.md`** : une entrée `local` du **même nom `umcp`**, qui gagne sur l'entrée user :

  ```sh
  claude mcp add --scope local --transport http umcp \
    http://127.0.0.1:7337/mcp/<profil> \
    --header 'Authorization: Bearer ${UMCP_TOKEN}'
  ```

  Rien n'est commité, aucune approbation n'est demandée, et l'entrée suit sous-dossiers et worktrees. Coûts : une commande par projet, l'avertissement « Conflicting scopes » permanent, et le header à répéter.
- **V1.1, documenté dans `docs/branchement.md`** : un `.mcp.json` de projet (commité, imposé à l'équipe, approbation par projet), ou une variable dans l'URL de l'entrée user, `/mcp/${UMCP_PROFILE:-}` (elle dépend de l'environnement hérité par VS Code). C'est pour cette dernière que `/mcp/` vaut `/mcp`.

## 8. Lancement des Serveurs agrégés

Source : [ADR 0004](adr/0004-le-gateway-interprete-npx-et-uvx.md).

### 8.1 Lanceurs

- **`npx` et `uvx` sont interprétés, jamais exécutés.** Le Gateway lit le paquet et sa version dans les `args`, installe le paquet une fois dans son magasin, puis lance son exécutable directement, sans wrapper. Formes reconnues en V1 : `npx` avec `-y` et `-p` (plusieurs `-p` possibles), `uvx` avec `--from` et `--with`, et `uv tool run`.
- **Forme non reconnue** (option npx inconnue, `-c`) : l'entrée se lance telle qu'écrite, wrapper compris, avec le node ou l'uv géré en tête du `PATH`, et lève le Problème « lancé avec wrapper ».
- **`"command": "node"`** se lance tel qu'écrit, mais avec le node géré, téléchargé au premier besoin (sous `systemd --user`, le node de nvm n'est pas dans le `PATH`). Pas de Version par défaut, pas de ménage du magasin. C'est le cas de coolify, lancé depuis un clone.
- **`"command": "umcp"`** : voir 8.9.
- **`docker run`** est interprété (section 8.8), et sa Version par défaut suit 8.2. Une forme que le parseur ne lit pas se lance telle qu'écrite.
- **Les autres lanceurs** (`bunx`, `pnpm dlx`, `sh -c`, un chemin absolu) se lancent tels qu'écrits.
- L'entrée garde la forme `mcpServers` dans les deux sens : un bloc copié depuis Claude Code se colle tel quel, et une entrée de la Config se recolle dans Claude Code. Le diagnostic passe par `/health` et le journal : `ps` montre `node …/packages/<paquet>@<version>/…`, pas `npx`.

### 8.2 Versions

- **`pkg@1.2.3`** : l'entrée est épinglée et ne reçoit aucune proposition de mise à jour.
- **`pkg` ou `pkg@latest`** : l'entrée suit la **Version par défaut** du paquet, dans `defaultVersions` (section 6.2), commune à toutes les entrées qui le citent sans version.
  - À la première installation, le Gateway résout `latest` et écrit la version dans la Config, par le même chemin d'écriture ciblée que l'UI.
  - Elle ne bouge plus d'elle-même. Une vérification quotidienne, aussi lançable depuis l'UI, cherche les nouvelles versions, et l'UI propose « mettre à jour 3.2.2 → 3.3.0 ».
  - Accepter modifie toutes les entrées qui la suivent : Découverte, puis vidage des instances en cours.
- **Toute autre forme** (`@^3`, `@next`) : erreur d'entrée.
- **Images docker** : le même mécanisme, avec le digest pour version.
  - `image@sha256:…` : l'entrée est épinglée, lancée telle quelle, et ne suit rien.
  - `image` ou `image:tag` (sans tag, `latest`) : l'entrée suit la Version par défaut de `image:tag`, dans `defaultVersions.docker`. À la première résolution, le Gateway lit le digest du tag auprès du registre de l'image, l'écrit dans la Config, et lance `image@digest` (le tag disparaît de la ligne de commande). Un redémarrage relance le même digest, sans réseau. Si le registre ne répond pas à la première résolution, c'est un échec au démarrage (8.7), sauf si le daemon local détient le tag (`docker image inspect`) : une image construite ici (`docker build -t foo:dev`) n'a pas de digest de dépôt, elle est lancée telle qu'écrite, sans rien écrire dans la Config, avec un avertissement `launch.image_local` au journal.
  - La vérification quotidienne interroge le registre de chaque tag suivi (API registre v2, accès anonyme, jeton si le registre en demande un) et propose le nouveau digest quand le tag a bougé. Les digests n'ont pas d'ordre : tout digest différent est une proposition. La proposition porte la date de construction de l'image (`created` de sa config) quand le registre la donne, car `mcp/grafana` ne publie pas de label de version. L'UI l'affiche dans le même panneau que celles de npm et de PyPI.
  - Un registre privé qui exige un identifiant n'est pas lu : l'entrée reste en échec à la première résolution, ou sans proposition ensuite. L'opérateur épingle alors par digest.
- *Laissé à l'implémentation* : l'heure de la vérification quotidienne.

### 8.3 Binaires dont dépend un serveur

- Un binaire distribué comme paquet s'épingle **dans l'entrée**, avec la syntaxe `-p` de npx. Les exécutables de tous les paquets de l'entrée passent en tête du `PATH` du serveur. Pour heroku : `-p @heroku/mcp-server@1.2.13 -p heroku@11.12.1 heroku-mcp-server`. Sans CLI ≥ 11 dans son `PATH`, `@heroku/mcp-server` 1.2.13 lance un `heroku repl` qui n'existe pas en 10.17 et boucle, ou passe en silence à `npx -y heroku@latest`.
- Un binaire qui n'est pas un paquet (docker) reste un prérequis du poste, documenté.

### 8.4 Magasin et runtimes

- **Runtimes** : chaque release du Gateway fixe une version de node (npm inclus) et d'uv, avec leurs SHA-256, dans `runtimes.json`. Le Gateway les télécharge au premier besoin, depuis nodejs.org et les releases GitHub d'uv, vérifie l'empreinte et les range dans `$XDG_DATA_HOME/universal-mcp/runtimes/`. uv installe lui-même un Python géré si un paquet en demande un. node, npm et uv ne sont plus des prérequis du poste.
- **Paquets** : `$XDG_DATA_HOME/universal-mcp/packages/`, un dossier par paquet et par version, partagé entre les entrées. Installation par `npm install --prefix` ou un venv par paquet, avec les runtimes gérés : le résultat est celui de npx, scripts d'installation compris. Les caches de npm et d'uv de ces installations sont dans `$XDG_DATA_HOME/universal-mcp/cache/` (`npm_config_cache`, `UV_CACHE_DIR`) : sous le sandbox de l'unit, `~/.npm` et `~/.cache/uv` sont en lecture seule (section 14.2).
- **Détails d'installation** : l'archive de node est un `.tar.gz`, défait par le `tar` du poste. Un dossier de paquet ou de runtime porte un fichier `.umcp-installed`, écrit en dernier : sans lui, le dossier est une installation interrompue et on la refait. Les paquets d'une entrée s'installent l'un après l'autre. `pkg` et `pkg@latest` suivent `defaultVersions`. Si la Config n'a pas de ligne pour le paquet, `npm view` résout `latest` à la première installation et la version est écrite dans `defaultVersions` : un redémarrage relance la même version, sans réseau. La vérification quotidienne part 24 h après le démarrage du Gateway, puis toutes les 24 h.
- **Détails PyPI** : un paquet PyPI s'installe par `uv tool install nom==version`, dans `packages/pypi/<nom>@<version>/` (nom normalisé PEP 503), avec `UV_TOOL_DIR` et `UV_TOOL_BIN_DIR` dans ce dossier : un venv par paquet et par version, dont les exécutables sont dans `bin/`. uv y installe un Python géré sous `$XDG_DATA_HOME/universal-mcp/python/` quand le paquet en demande un. Chaque paquet de `--from` et `--with` a son venv, et l'exécutable à lancer doit se trouver dans l'un d'eux. Sans version, le paquet suit `defaultVersions.pypi` ; si la Config n'a pas de ligne pour lui, `uv pip compile` résout `latest` et la version est écrite dans `defaultVersions.pypi`. Le Python géré n'est pas nettoyé par le ménage.
- **Quand** : à la Découverte d'une entrée nouvelle ou modifiée, ou au lancement si le dossier manque. Une fois installé, un lancement ne touche plus au réseau.
- **`PATH` du serveur** : le `.bin` des paquets de l'entrée, puis le runtime géré, puis le `PATH` du Gateway. L'`env` de l'entrée peut le redéfinir.
- **Ménage** : après chaque changement de Config appliqué, le Gateway supprime les paquets et les runtimes que plus rien ne vise.
- **Réseau sortant** : registre npm, PyPI, nodejs.org et GitHub, pour installer et pour la vérification quotidienne, et le registre de chaque image suivie (Docker Hub, ghcr.io…) pour résoudre son digest.

### 8.5 Env transmis

- **Base** : la liste blanche du SDK MCP (`getDefaultEnvironment()` : `HOME`, `USER`, `LOGNAME`, `SHELL`, `PATH`, `TERM`), plus `LANG` et `XDG_RUNTIME_DIR`, copiées de l'env du Gateway. `PATH` est complété comme en 8.4.
- **Ensuite, l'`env` de l'entrée**, Secrets résolus, qui peut tout redéfinir.
- **Rien d'autre** : ni `UMCP_*`, ni `DISPLAY`, ni le reste de l'env du Gateway.
- **Variable absente de l'entrée** : non transmise. **Référence vers un Secret absent ou vide** : `config_missing`, détecté avant tout lancement (section 9.7).

### 8.6 `${VAR}` dans `command` et `args`

- Le Gateway expanse `${VAR}` et `${VAR:-défaut}` (la syntaxe de Claude Code) **depuis l'env qu'il donne au serveur** (8.5), jamais depuis son propre environnement.
- Une variable absente de cet env reste littérale, pour que les enveloppes `sh -c` marchent. `$VAR` sans accolades n'est pas expansé.
- Si `${VAR}` vise une variable dont la valeur vient d'un Secret, le Gateway l'accepte mais lève le Problème « secret dans la ligne de commande » : la valeur est visible dans `ps` et `/proc/<pid>/cmdline`. Elle reste masquée dans toutes les sorties.
- `${secret:…}` écrit directement dans `command` ou `args` est une erreur d'entrée.
- Dans `env`, `${VAR}` sans `secret:` rend l'entrée invalide (« référence d'environnement non supportée, utilise `${secret:…}` »).

### 8.7 Échec d'installation ou de lancement

- Une installation, un téléchargement de runtime ou un lancement raté compte comme un **échec au démarrage**, donc comme un crash (section 9.3). La sortie de npm ou d'uv tient lieu de fin de stderr, masquée. Hors ligne, l'installation réessaie au rythme du backoff.
- Pas de repli sur le node du poste.

### 8.8 docker

- **`"command": "docker"` suivi de `run`** est parsé en options, image et arguments du conteneur. Ce qui suit l'image va au conteneur : le `-t stdio` de l'entrée grafana n'est pas l'option `-t` de docker.
- **Au lancement**, le Gateway ajoute `-i` et `--rm` quand ils manquent, puis `--name umcp-<gateway>-<entrée>-<n>` et `--label umcp.gateway=<gateway>`. L'opérateur y met une image fixe.
- **Identité d'un conteneur** : `<gateway>` est l'id du Gateway, les 8 premiers caractères hexadécimaux du SHA-256 de son dossier de données. Deux Gateways sur le même démon (celui installé, `bun run dev`, les tests) ont donc des ids différents, et un Gateway relancé sur le même dossier retrouve les conteneurs du précédent. `<n>` compte les lancements du Gateway : chaque instance a son propre nom, et la remplaçante d'une instance qui finit ses appels (relance, Secret remplacé, entrée modifiée, crash) ne réclame pas le nom d'un conteneur encore là.
- **`memoryMax` devient `-m`** : la valeur est recopiée telle quelle (docker lit K, M, G et T en base 1024, comme la Config). Un `-m` ou `--memory` déjà écrit dans `args` est ignoré : `memoryMax` l'emporte, avec le Problème « `-m` ignoré » (`docker_memory_replaced`, avertissement, entrée). Un `--memory-swap` écrit part avec lui, sous le même Problème : docker refuse un swap plus petit que `-m`. Sans `memoryMax`, le `-m` et le `--memory-swap` écrits restent. dockerd applique `-m` quel que soit le mode d'isolation du Gateway : le Problème `memory_max_ignored` ne concerne donc pas une entrée docker lue par le parseur.
- **Option qui casse le relais stdio** (`-d`, `--detach`, `-t`, `--tty`, seuls ou groupés comme `-it`, avant l'image) : erreur d'entrée, avec son Problème (`entry_invalid`).
- **`--name` déjà écrit** : remplacé par le nom de l'instance, avec le Problème « `--name` remplacé » (avertissement, entrée), pour que l'arrêt et le nettoyage retrouvent le conteneur.
- **Forme non lue** (option inconnue, qui peut attendre une valeur et rend la place de l'image incertaine ; `docker` sans `run` ; `run` sans image) : l'entrée se lance telle qu'écrite, sans Problème, et ne suit aucune Version par défaut.
- **Version par défaut** : une image sans digest est lancée à son digest (8.2). Les images ne s'installent pas dans le magasin : dockerd garde les siennes, et le ménage n'y touche pas.
- Le conteneur tourne sous dockerd, hors de la sous-cgroup du serveur : `cgroup.kill` ne l'atteint pas. La doc le dit.
- **RAM dans `/health`** : pour une entrée lancée comme conteneur, c'est-à-dire lue comme `docker run` une fois ses variables développées, `memory_mib` est le `memory.current` de la cgroup du conteneur, dans les deux modes d'isolation. Le Gateway trouve le conteneur de l'instance en cours par `docker inspect` sur son nom (son pid), puis lit la cgroup de ce pid. Cette mesure compte le page cache et diffère du PSS des autres serveurs : `/health` le dit par `memory_includes_page_cache: true`, et l'UI par « RAM conteneur » et une info-bulle. Un conteneur arrêté ou illisible n'a pas de RAM.
- **Arrêt** : le Gateway ne compte pas sur l'EOF de stdin. Quand l'entrée est une forme lue, il lance `docker kill` sur le nom de l'instance par `Platform.run`, à l'arrêt du serveur, à l'inactivité et après un crash (section 9.5). Une forme non lue n'a pas de nom connu : rien n'est tué.
- **Orphelins** : au démarrage, avant de lancer quoi que ce soit, le Gateway liste les conteneurs qui portent son label (`docker ps -a --filter label=umcp.gateway=<gateway>`) et les supprime par `docker rm -f`, par id. Les conteneurs d'un autre Gateway, ceux de l'utilisateur, même nommés `umcp-…`, et le conteneur où tourne le Gateway (projet compose `umcp`) ne portent pas ce label : il n'y touche pas. Sans docker, ou démon arrêté, la liste échoue et le Gateway n'a rien à nettoyer (journal `debug`, `container.sweep_skipped`).

### 8.9 Serveur maison

- Son entrée vise le binaire du Gateway par son nom : `"command": "umcp", "args": ["modules", "<module>"]`, avec les variables `<API>_*` du Module dans `env`.
- Quand `command` vaut son propre nom, le Gateway relance le fichier qui tourne (`process.execPath`), sans chercher dans le `PATH`. En dev, il relance `bun` sur les sources. Le Serveur maison suit donc toujours la version du Gateway.

## 9. Supervision

### 9.1 Arbre de process

- L'unit porte `Delegate=yes` et `DelegateSubgroup=gateway` : le MainPID vit dans la feuille `…/umcp.service/gateway`. Chaque Serveur agrégé vit dans une sous-cgroup sœur `…/umcp.service/srv-<nom>`, posée avant l'exec par `Bun.spawn({ cgroup })`, dans `platform`.
- Le client SDK passe donc par un **transport stdio maison** bâti sur ce spawn : le `StdioClientTransport` du SDK lance par `child_process`, sans cgroup.
- **Séquence d'arrêt** d'un serveur : fermer stdin, attendre 2 s ; `SIGTERM` à chaque pid de `cgroup.procs`, attendre 2 s ; `cgroup.kill` ; attendre `populated 0` dans `cgroup.events`, puis `rmdir`.
- **`KillMode=mixed`** : à un `systemctl stop`, seul le Gateway reçoit `SIGTERM` et applique lui-même la séquence à tous ses serveurs, en parallèle.
- **Sans délégation** (dev sous `bun`, CI), le Gateway le détecte au démarrage et se replie sur un **groupe de process** (`detached`, puis `kill(-pgid)`). `/health` affiche `isolation: "process-group"`. Après un `SIGKILL` du Gateway dans ce mode, rien ne nettoie : on compte sur l'EOF de stdin. C'est documenté, sans code de nettoyage, sauf pour les conteneurs docker, que le Gateway suivant supprime au démarrage (section 8.8).
- La CI teste les deux modes (section 3.6).

### 9.2 Crash

- Un **crash** est une sortie non demandée, même avec le code 0. Il est détecté à la fin de l'enfant direct ou de son stdout, au premier des deux, **jamais à une erreur d'écriture** (pas d'`EPIPE` sous Bun, oven-sh/bun#45882). Dès la détection, le Gateway vide la sous-cgroup.
- Pas de relance immédiate : c'est le prochain appel qui relance, sous réserve du backoff.
- Les appels en cours échouent, avec une erreur qui nomme le serveur. **Ils ne sont pas rejoués** : le Gateway ne sait pas si un tool a des effets de bord.

### 9.3 Backoff et En échec

- On compte les crashs consécutifs ; un échec au démarrage compte comme un crash. Le compteur revient à zéro quand une instance a tourné 5 min, ou a été arrêtée normalement.
- **Backoff** : la relance après le 1er crash est immédiate ; ensuite, délai minimal de 1 s, puis 2, 4, 8, plafonné à 30 s. Un appel qui arrive pendant le délai attend sa fin, puis déclenche la relance.
- **En échec au 5e crash consécutif** : les appels échouent tout de suite, avec un message qui nomme le serveur, donne la cause et renvoie à l'UI. Le passage lève un Problème et une ligne `error`, avec le code de sortie ou le signal et la fin de stderr masquée. Les crashs précédents n'alertent pas : ils restent visibles dans `/health`.
- **On ne sort jamais seul de l'état En échec** : il faut « Relancer » dans l'UI, une modification de l'entrée, le remplacement d'un Secret qu'elle référence, ou un redémarrage du Gateway.

### 9.4 Délais

Réglables par entrée (section 6.4) :

- **Démarrage, `startupTimeout` (60 s)** jusqu'à la première réponse. Au-delà, on vide la sous-cgroup et on compte un crash.
- **Sonde `server/discover` au démarrage : 10 s**, ou la moitié de `startupTimeout` s'il est sous 20 s, pour laisser du temps au second essai (section 5.2). Non réglable. Après un `initialize` envoyé sans sonde et refusé par une erreur JSON-RPC, le démarrage suivant sonde encore, avec tout `startupTimeout` : un serveur `2026-07-28` lent à démarrer garde sa chance. Ce délai long reste en place tant que ses démarrages aboutissent en `2026-07-28`.
- **Sonde de vie toutes les 30 s** tant que le serveur tourne. Sa requête dépend de la version négociée : `ping` jusqu'à `2025-11-25`, `server/discover` à partir de `2026-07-28`, qui n'a plus de `ping` (le client du SDK refuse de l'envoyer). Après deux sondes sans réponse en 10 s, le serveur est déclaré bloqué, arrêté et compté comme crashé. La sonde n'est pas une activité. Ces deux valeurs ne sont pas réglables.
- **Appel, `callTimeout` (5 min)** : section 5.5.

### 9.5 Arrêt et vidage

- **Entrée modifiée ou Secret remplacé** : l'ancienne instance passe à `stopping`. Elle ne reçoit plus d'appel et termine ceux qu'elle a, chacun borné par son délai d'appel. Les nouveaux appels lancent tout de suite une nouvelle instance ; les deux coexistent le temps du vidage.
- **Entrée retirée ou désactivée** : le même vidage, sans nouvelle instance.
- **Arrêt du Gateway** : vidage plafonné à 10 s, puis séquence d'arrêt. Les flux `subscriptions/listen` sont coupés tout de suite. Claude Code rejoue une fois les appels coupés qui portent `readOnlyHint` ou `idempotentHint`.
- **Arrêt sur inactivité, arrêt général** : aucun appel en cours, rien à vider.
- **Conteneur docker** (section 8.8) : la séquence d'arrêt, et la fin du process après un crash, lancent `docker kill` sur le nom de l'instance (`umcp-<gateway>-<entrée>-<n>`) par `Platform.run`. L'appel part en même temps que la fermeture de stdin et se borne à 2 s, comme chaque étape : la séquence garde son budget. Un `docker kill` qui échoue (démon arrêté, conteneur déjà parti) est journalisé en `warn` (`container.kill_failed`) et ne bloque rien.
- **Retour au repos** : arrêter un serveur libère tout ce qui le concerne côté Gateway (client SDK, transport, tampons de stderr). Seul le dernier crash, de taille bornée, survit.

### 9.6 Lazy-load, Instantané et Découverte

- **Lazy-load** : un Serveur agrégé démarre au premier appel et s'arrête après `idleTimeout` (10 min) sans activité, ou jamais avec `"never"`. L'activité, ce sont les requêtes des Sessions vers ce serveur ; le délai court à partir de la fin du dernier appel. La sonde de vie et la Découverte ne comptent pas.
- **Instantané** : les tools (noms, schémas, annotations), les instructions, la version et la révision du protocole d'un serveur. Il est stocké sous `$XDG_STATE_HOME/universal-mcp/` et survit à un redémarrage. `tools/list` répond depuis les Instantanés, sans lancer de serveur.
- **Découverte immédiate**, en tâche de fond, pour une entrée nouvelle ou modifiée : le Gateway installe si besoin, lance le serveur, lit ses tools, écrit l'Instantané et notifie `list_changed`. Le serveur s'endort ensuite normalement. Un Secret remplacé ne déclenche pas de Découverte.
- **Révision du protocole** : si l'Instantané porte une révision antérieure à `2026-07-28`, le démarrage envoie `initialize` sans sonder. Le démarrage suivant sonde à nouveau après une entrée modifiée ou une mise à jour de version acceptée (l'Instantané est effacé), un changement des seules options de l'entrée (sans redémarrer l'instance en cours), un Secret remplacé, « Relancer », ou quand le serveur annonce une autre version que celle de l'Instantané. Une sonde demandée et pas encore faite est oubliée si le Gateway redémarre.
- **Rafraîchissement** à chaque démarrage du serveur et à chaque `notifications/tools/list_changed` qu'il émet. Pas de rafraîchissement périodique.
- **Découverte en échec** : pas d'Instantané, donc aucun tool de ce serveur, et un Problème « Découverte en échec : aucun tool exposé ». Elle est retentée quand la cause est levée : Config corrigée, Secret saisi, ou « Relancer ».
- **Changement de format** de l'Instantané à une mise à jour du binaire : tous les Instantanés sont invalidés et redécouverts.
- *Laissé à l'implémentation* : le format sur disque de l'Instantané (un fichier JSON par entrée suffit) et la façon de marquer sa version de format.

### 9.7 États d'un Serveur agrégé

La valeur machine est en anglais ; le terme français sert dans la doc et l'UI. L'implémentation peut étendre la liste.

| État | Valeur | Sens | Prochain appel |
| --- | --- | --- | --- |
| Endormi | `sleeping` | ne tourne pas, rien à signaler | le démarre |
| Démarrage | `starting` | lancé, attend sa première réponse | attend |
| Actif | `running` | répond | passe |
| Arrêt | `stopping` | se vide de ses appels en cours | va à la nouvelle instance s'il y en a une, sinon « tool inconnu » |
| Arrêt inattendu | `crashed` | mort sans qu'on le demande, backoff en cours | attend la fin du délai, puis relance |
| En échec | `failed` | 5 crashs consécutifs | échoue tout de suite |
| Config manquante | `config_missing` | un Secret référencé est absent ou vide ; jamais lancé | échoue tout de suite |
| Invalide | `invalid` | entrée rejetée par la validation | aucun tool |
| Désactivé | `disabled` | `"disabled": true` | aucun tool |

« Bloqué » n'est pas un état : un serveur bloqué passe à `crashed`, et la cause reste visible dans `/health`.

### 9.8 `/health`

- Le bearer est exigé, comme partout : systemd surveille le process, pas une URL.
- **Toujours HTTP 200** quand le Gateway répond. `status` passe à `degraded` si la Config est en erreur, ou si un serveur est `failed`, `config_missing` ou `invalid`. Une réponse autre que 200 veut dire que le Gateway lui-même ne va pas.
- **Fin de stderr** : gardée après un crash (50 lignes au plus, masquées), libérée au prochain démarrage réussi. Rien après un arrêt normal.
- **`last_crash.after_probe`** : présent seulement quand les deux essais d'un démarrage ont échoué (section 5.2). `outcome` dit ce qu'a donné la sonde (`silence` ou `exit`), `cause` pourquoi `initialize` a échoué ensuite.
- Aucune valeur de Secret, seulement des noms.

```jsonc
{
  "status": "degraded",            // ok | degraded
  "version": "0.1.0",
  "uptime_s": 86400,
  "isolation": "cgroup",           // cgroup | process-group
  "config": { "state": "ok", "loaded_at": "…" },   // ou state: "error" + ligne/colonne
  "memory": { "gateway_pss_mib": 61, "servers_mib": 412 },
  "servers": {
    "mongo": {
      "state": "running", "since": "…", "pid": 4242,
      "memory_mib": 180,           // memory.current de sa sous-cgroup (absent en process-group)
      "in_flight": 1, "idle_timeout": "10m",
      "tools": 23, "snapshot_at": "…", "protocol": "2025-11-25",
      "crashes": 0
    },
    "heroku": {
      "state": "failed", "since": "…", "crashes": 5,
      "last_crash": { "at": "…", "cause": "exit", "code": 0,
                      "stderr_tail": ["…«secret:heroku/HEROKU_API_KEY»…"] }
    },
    "fs": { "state": "config_missing", "missing": ["fs/FS_API_KEY"] }
  }
}
```

### 9.9 Préchauffer et Arrêter tout

Deux routes de l'API d'admin, protégées par le bearer, sans bouton dans l'UI. Elles servent à `measure.py`, qui les appelle avec `curl`, et sont tenues stables.

- **`POST /api/prewarm`** lance tous les Serveurs agrégés lançables (tous sauf `disabled`, `invalid`, `config_missing` et `failed`), et ne répond que quand chacun est `running` ou a échoué. Les serveurs préchauffés **ignorent `idleTimeout` jusqu'à l'arrêt général** : la mesure n'a pas besoin de toucher à la Config.
- **`POST /api/stop-all`** arrête tout, gracieusement, et ne répond que quand toutes les sous-cgroups sont vides. Il rétablit le délai d'inactivité.

### 9.10 Crash du Gateway

- L'unit porte `Restart=on-failure`, `RestartSec=1s` et la limite de démarrage par défaut de systemd. À la mort du MainPID, systemd vide la cgroup de l'unit : aucun orphelin.
- Au redémarrage : serveurs endormis, Instantanés relus, Sessions reconnectées en ~1 s, appels en cours perdus.
- **L'état de supervision n'est pas persisté** (compteurs, En échec, fin de stderr, Erreurs d'exécution, dernière utilisation des Jetons) : un redémarrage du Gateway vaut « Relancer » pour tous.

### 9.11 Limites de ressources

- Aucune limite par défaut.
- `memoryMax` par entrée s'écrit dans le `memory.max` de la sous-cgroup. Un dépassement tue ce serveur seul et compte comme un crash. En mode groupe de process, le réglage est ignoré et un Problème le signale. Une entrée docker fait exception : `memoryMax` passe en `-m` (section 8.8), que dockerd applique dans les deux modes, sans Problème.
- **Filet sur le Gateway lui-même** : en mode cgroup, le Gateway écrit un plafond dans le `memory.max` de sa feuille `gateway` (`packages/platform`, `cgroup.ts`), et `0` dans `memory.swap.max`, pour qu'une fuite finisse en OOM au lieu de partir en swap. Les Serveurs agrégés sont dans des sous-cgroups voisines : le plafond ne les touche pas. Une fuite du Gateway finit en OOM du MainPID, puis en relance par systemd (`Restart=on-failure`, section 9.10). Un `MemoryMax=` dans l'unit couvrirait aussi les serveurs, et un `MemoryHigh=` ralentirait la fuite sans l'arrêter : ni l'un ni l'autre n'est utilisé.
- **Valeur du plafond** : la clé `settings.gatewayMemoryMax`, avec la syntaxe du `memoryMax` d'une entrée (`1536M`, `2G`), `1G` (1073741824) par défaut. Sous `256M`, ou illisible, elle est refusée : 422 par l'API, et dans le fichier le réglage est écarté (`setting_discarded`) et 1 Gio s'applique. 256M fait environ trois fois le pic mesuré sur un Gateway installé (84 Mio). Cette clé remplace la variable d'environnement `UMCP_GATEWAY_MEMORY_MAX`, qui n'est plus lue.
- **Les enfants de `Platform.run` comptent dans ce plafond** : les installations npm et uv, tar et le CLI docker restent dans la feuille `gateway`. Une grosse installation peut donc faire tuer le Gateway sans qu'il fuie lui-même, et relever la clé y répond.
- **Écriture** : au démarrage, puis à chaque rechargement de la Config où la valeur voulue diffère de celle en vigueur. Retirer la clé ramène à 1 Gio.
- **Mesure comparée** : avant d'écrire, le Gateway lit ce qu'occupe sa feuille, `memory.current` moins l'`inactive_file` de `memory.stat`, que le noyau reprend avant de tuer. Une valeur sous cette mesure n'est pas écrite et lève `gateway_memory_max_too_low` : à chaud, l'ancien plafond reste ; au démarrage, la feuille est neuve et reçoit 1 Gio.
- En mode groupe de process, il n'y a pas de feuille : rien n'est écrit, et `/health` indique `isolation: "process-group"`. Si la clé est posée, le Problème `gateway_memory_max_ignored` le dit, comme pour le `memoryMax` d'une entrée.
- Une écriture qui échoue lève le Problème `gateway_memory_limit_failed` (avertissement, porté par le Gateway) et n'empêche pas le démarrage.
- Pas de `pids.max`.

## 10. Coffre, Secrets et Jetons

Source : [ADR 0003](adr/0003-coffre-chiffre-cle-systemd-creds.md).

### 10.1 Coffre

- **Ce qu'on protège** : la lecture du disque (sauvegardes, copie du dossier, dotfile commité), l'affichage à l'écran et les logs. Pas un process du même utilisateur : il lit déjà l'env de chaque serveur dans `/proc/<pid>/environ`.
- **Fichier** : `$XDG_DATA_HOME/universal-mcp/secrets.json`, mode `0600`. Les noms y sont en clair ; chaque valeur est chiffrée en AES-256-GCM (WebCrypto), avec un IV aléatoire, et le nom du Secret comme données associées. Le Coffre garde aussi les empreintes SHA-256 des Jetons.
- **Clé maître unique**, fournie par `platform` :

  | Contexte | Fournisseur |
  | --- | --- |
  | V1, service `systemd --user` | `$CREDENTIALS_DIRECTORY/universal-mcp-key`, rempli par `LoadCredentialEncrypted=` depuis `~/.config/credstore.encrypted/`, scellée par `systemd-creds --user encrypt` (TPM2) |
  | Dev (`bun` sur les sources) et tests | fichier de clé local |
  | V1.1, launchd | Keychain via `Bun.secrets` |
  | V1.1, Docker | secret monté dans le conteneur |
  | V1.7, service `systemd --user` sans TPM2 | le même credential, scellé par la clé d'hôte `/var/lib/systemd/credential.secret` |

- **Sans TPM2** : `umcp install` laisse `systemd-creds` en mode `auto`, qui prend le TPM2 quand il y en a un et la clé d'hôte sinon. Une copie du dossier personnel ne suffit toujours pas pour lire les Secrets. Une image du disque entier suffit, puisqu'elle contient la clé d'hôte. Réinstaller l'OS perd la clé.
- Le trousseau de l'OS (KWallet) n'est pas utilisé : il dépend du déverrouillage à la connexion, ce qui exclut un démarrage au boot.
- **Perte de la clé** (TPM réinitialisé, carte mère changée) : il faut ressaisir ou restaurer tous les Secrets. La sauvegarde (10.6) est le filet.
- **À vérifier au V0** : le chargement par `LoadCredentialEncrypted=`, dans une unit `--user`, d'un credential `--user` scellé par TPM2, sur le poste (systemd 261).

### 10.2 Référencer un Secret

- **Syntaxe** : `"HEROKU_API_KEY": "${secret:heroku/HEROKU_API_KEY}"`. La valeur reste une chaîne, et le préfixe `secret:` la distingue du `${VAR}` de Claude Code.
- **Seulement comme valeur entière** d'une variable d'`env`, d'une clé d'un objet d'`env`, ou d'un en-tête de `settings.otel.headers`. Pour un en-tête, le Secret contient donc toute la valeur, `Bearer` compris. Pas au milieu d'une chaîne : si le secret est une URI qui contient le mot de passe, c'est l'URI entière qui va dans le Coffre. Pour la ligne de commande, voir 8.6.
- **Un seul espace de noms**. Renommer une entrée ne casse pas la référence ; deux entrées peuvent viser le même Secret.
- **Résolution** au moment de lancer le serveur pour `env`, et à chaque lot envoyé au Collecteur pour les en-têtes : une valeur remplacée part avec le lot suivant, sans redémarrage.
- **En-tête dont le Secret manque** (absent, vide, ou avec un saut de ligne ou un caractère hors Latin-1) : l'export des logs et celui des spans sont suspendus, les lignes et les spans attendent dans leurs files (section 13) et un Problème nomme le Secret. Le reste du Gateway n'est pas touché.

### 10.3 Copier-coller et valeurs en clair

- **Coller dans l'UI**, le chemin normal : l'UI liste chaque variable d'`env` avec une case « secret », précochée quand le nom contient `KEY`, `TOKEN`, `SECRET`, `PASSWORD`, `PASS`, `CREDENTIAL`, `URI`, `CONNECTION_STRING` ou `DSN`. Les valeurs cochées partent dans le Coffre, et le fichier reçoit une référence. Par ce chemin, un secret en clair n'atteint jamais le fichier.
- **Coller un `${VAR}` dans l'UI** : `${VAR:-défaut}` devient la valeur littérale du défaut (variable retirée si le défaut est vide) ; `${VAR}` sans défaut devient une ligne à remplir, secrète ou non, ou à supprimer.
- **Une valeur en clair dont le nom ressemble à un secret, écrite à la main**, est acceptée et le serveur tourne. L'UI la masque, lève le Problème « secret probable en clair » et propose « déplacer dans le Coffre » en un clic (`POST /api/secrets/import-plaintext`).
- **En-tête du Collecteur en clair** : quand son nom ressemble à un secret (la liste ci-dessus, plus `auth` et `cookie`), il lève le même Problème, porté par la Config, et sa valeur est masquée. `import-plaintext` ne le déplace pas : on crée le Secret et on écrit la référence dans la Config.
- **Enveloppes `sh -c` qui chargent un fichier d'env** : acceptées telles quelles. Rapatrier ces secrets fait partie de la bascule (section 15).

### 10.4 Cycle de vie d'un Secret

- **L'API ne fait qu'écrire les valeurs.** En lecture, elle renvoie pour chaque Secret son nom, ses dates de création et de modification, les entrées qui le référencent, les en-têtes de `settings.otel.headers` qui le citent, et son état : OK, vide ou orphelin. Jamais la valeur, pas même un aperçu.
- **Remplacer un Secret** compte comme une modification des entrées qui le référencent, sans Découverte (section 6.8). Un serveur En échec qui le référence en sort.
- **Supprimer un Secret encore référencé** : l'UI liste les entrées concernées et demande confirmation ; elles passent en `config_missing`. Un Secret cité par un en-tête du Collecteur compte comme utilisé, et la confirmation dit que l'export s'arrêtera.
- **Secret orphelin** : signalé. Quand on retire la dernière entrée ou le dernier en-tête qui l'utilisait, l'UI propose de le supprimer.

### 10.5 Masquage

- Avant toute écriture vers l'extérieur, le Gateway remplace chaque valeur du Coffre par `«secret:<nom>»`. Ça vaut pour le stderr des serveurs, les `notifications/message`, les erreurs relayées aux Sessions, le journal, l'export vers le Collecteur, `/health`, l'API et l'UI. Le logger est le seul point de sortie (section 13) : l'export reçoit ses lignes une fois masquées.
- **Secret objet** : chaque valeur de l'objet est masquée, ainsi que sa forme JSON complète et sa forme échappée en JSON.
- **Secret de moins de 8 caractères** : masqué quand même, mais il lève le Problème « Secret trop court pour un masquage fiable ».
- **Garde-fou en CI** : un test d'intégration enregistre des Secrets témoins et lance un faux serveur qui affiche son env sur stderr et dans une erreur. Il vérifie qu'aucun témoin n'apparaît dans la Config, le Coffre, le dossier d'état, le journal, `/health` ou les réponses de l'API. Seul l'env du process enfant les contient.

### 10.6 Sauvegarde

- **Export** : on saisit une phrase de passe deux fois ; l'UI fait télécharger `umcp-secrets-<date>.age`, qui contient les noms et les valeurs de tous les Secrets. Format age en mode phrase de passe, avec `age-encryption` (l'implémentation JS officielle), embarqué par `--compile`. L'export se relit avec `age -d`, même sans le Gateway. Aucune valeur n'est affichée.
- **Restauration en deux appels, sans état côté serveur** : `POST /api/backup/inspect` reçoit le fichier et la phrase de passe et renvoie les noms et les conflits, sans valeur ; `POST /api/backup/restore` reçoit le fichier, la phrase de passe et, pour chaque Secret existant, « écraser » ou « garder ».
- L'export ne contient que les Secrets : la Config se sauvegarde comme n'importe quel fichier.
- Pas de bouton « révéler », pas de clé de secours affichée.

### 10.7 Jetons

- **Autant de Jetons que voulu**, un par Agent : un nom, l'empreinte SHA-256 de 256 bits aléatoires, gardée dans le Coffre, une date de création et une date de dernière utilisation (en mémoire seulement : après un redémarrage, l'UI affiche « pas encore utilisé depuis le démarrage »).
- **Affiché une seule fois, à sa création.** Chaque Jeton se révoque à part. `umcp install` crée le premier, `claude-code`.
- **Le nom sert à attribuer, pas à autoriser** : tous les Jetons voient la même chose, et le Profil reste choisi par l'URL. Restreindre un Jeton relèverait du RBAC, exclu.
- **Rotation sans coupure** : créer un Jeton, mettre à jour le client, révoquer l'ancien.
- *Laissé à l'implémentation* : l'encodage du jeton (base64url des 256 bits, éventuellement avec un préfixe lisible).

## 11. API d'admin et UI

### 11.1 Problèmes et Erreurs d'exécution

**Les Problèmes** sont déduits de l'état courant. Ils durent tant que leur cause existe ; il n'y a rien à acquitter. Leur liste complète :

| Problème | Sévérité | Porté par |
| --- | --- | --- |
| Fichier de Config illisible (ligne, colonne) | erreur | Config |
| Entrée `invalid`, avec sa raison | erreur | entrée |
| `config_missing`, avec les Secrets manquants | erreur | entrée |
| Secret d'un en-tête du Collecteur absent ou inutilisable (`otel_secret_unusable`) : l'export est suspendu | erreur | Gateway |
| En échec, avec la cause et la fin de stderr | erreur | entrée |
| Découverte en échec : aucun tool exposé | erreur | entrée |
| Clé inconnue | avertissement | Config ou entrée |
| Réglage, Profil, ligne de `defaultVersions` ou `defaultProfile` écarté | avertissement | Config ou Profil |
| Profil qui cite une entrée absente | avertissement | Profil |
| Profil qui masque un tool qu'aucun Instantané ne connaît | avertissement | Profil |
| Profil qui sélectionne un tool qu'aucun Instantané ne connaît (`profile_unknown_selected_tool`) | avertissement | Profil |
| Profil qui masque et sélectionne sur le même serveur (`profile_hide_and_only`) : la Sélection s'applique | avertissement | Profil |
| `defaultProfile.name` inconnu | avertissement | Config |
| Instructions d'un Profil tronquées (> 4 096 caractères) | avertissement | Profil |
| Collision de Noms exposés | avertissement | entrée |
| Nom exposé de plus de 117 caractères | avertissement | entrée |
| Secret probable en clair | avertissement | entrée, ou Config pour un en-tête du Collecteur |
| Secret dans la ligne de commande | avertissement | entrée |
| Lancé avec wrapper | avertissement | entrée |
| `--name` de `docker run` remplacé | avertissement | entrée |
| `memoryMax` ignoré en mode groupe de process (hors entrée docker lue) | avertissement | entrée |
| `-m` écrit ignoré au profit de `memoryMax` (entrée docker) | avertissement | entrée |
| Secret trop court pour un masquage fiable | avertissement | Secret |
| Payloads journalisés (`--log-payloads`) ; le texte dit qu'ils vont au Collecteur quand l'export est actif | avertissement | Gateway |
| `memory.max` du Gateway non écrit (`gateway_memory_limit_failed`) | avertissement | Gateway |
| `gatewayMemoryMax` sous la mémoire utilisée, donc pas appliqué (`gateway_memory_max_too_low`) | avertissement | Gateway |
| `gatewayMemoryMax` ignoré en mode groupe de process (`gateway_memory_max_ignored`) | avertissement | Gateway |
| Collecteur injoignable (`collector_unreachable`), avec l'adresse visée et la cause : connexion refusée, délai dépassé ou code HTTP (section 13) | avertissement | Gateway |

*Précision du spec* : la colonne « Sévérité » suit la répartition du ticket UI (erreurs, avertissements) pour les cas qu'il nomme ; les cas ajoutés ensuite sont classés en avertissement, puisque le service continue.

Ils s'affichent dans le bandeau global (un compteur, et une liste cliquable qui mène à l'entrée, au Profil ou au Secret), en pastille sur la ligne du serveur, et en détail dans sa page.

**Les Erreurs d'exécution** sont des événements datés :

- **Source** : les `notifications/message` de niveau `error` ou plus grave, venues de n'importe quel Serveur agrégé. Les `reason` connus des Modules (`auth_rejected`, `unreachable`, `upstream_error`, `contract_mismatch`) ont un affichage dédié qui nomme le Module.
- **Stockage** : en mémoire, 50 au plus par serveur, numérotées par une séquence. Non persistées.
- **Affichage** : « Erreurs récentes » dans la page du serveur ; « dernière erreur il y a … » sur sa ligne ; le nombre d'erreurs **non vues** dans le bandeau. Ouvrir la page du serveur les marque comme vues ; le curseur « vu » est gardé dans `localStorage`.
- Un crash isolé n'alerte pas : il reste visible par le compteur de crashs.
- Pas de notification bureau ni push : le message d'erreur que reçoit la Session renvoie déjà à l'UI, et le journal garde tout.

### 11.2 API

- **Sous `/api/`, sans version.** L'UI et l'API sortent du même binaire et partagent les définitions de `contracts`. Seules les routes de mesure sont tenues stables.
- **`/health` reste le contrat machine.** `/api/state` en dit plus (Problèmes, séquences d'erreurs, `boot_id`, état de la Config) ; les deux sont construits à partir du même état interne.
- `/api/state` porte un `boot_id`, tiré au hasard au démarrage. Pour chaque serveur, il porte la séquence de sa dernière Erreur d'exécution. *Laissé à l'implémentation* : le reste de sa forme, définie dans `contracts`.
- **Toute écriture sur une entrée ou un Profil porte un `If-Match`** (section 6.7). 412 sur conflit, 422 sur résultat invalide.
- **Les noms de Secret contiennent des `/`** : ils sont encodés dans le chemin.

| Méthode | Route | Rôle |
| --- | --- | --- |
| `GET` | `/api/whoami` | Nom du Jeton |
| `GET` | `/api/state` | État que l'UI interroge |
| `POST` | `/api/servers` | Ajouter une entrée |
| `GET` / `PUT` / `DELETE` | `/api/servers/:name` | Lire (avec l'`ETag`), modifier, retirer (et retirer des Profils) |
| `PATCH` | `/api/servers/:name` | Activer ou désactiver |
| `POST` | `/api/servers/:name/restart` | Relancer, ce qui fait sortir de l'état En échec |
| `POST` | `/api/servers/:name/stop` | Arrêter |
| `GET` | `/api/servers/:name/errors?since=` | Erreurs d'exécution |
| `POST` | `/api/prewarm` | Préchauffer (mesure) |
| `POST` | `/api/stop-all` | Arrêter tout (mesure) |
| `GET` / `POST` | `/api/profiles` | Lister, créer |
| `GET` / `PUT` / `DELETE` | `/api/profiles/:name` | Lire, modifier, supprimer. Le `PUT` refuse en 422 des `instructions` de plus de 4 096 caractères, sauf si elles sont identiques à celles stockées (section 7.4). Il lit et écrit `hide` et `only`, et refuse en 422 un doublon, une clé de `only` qui n'est pas un serveur du Profil, ou une nouvelle ligne de `hide` sur un serveur en Sélection (section 7.1) |
| `PUT` | `/api/default-profile` | Profil par défaut et son interrupteur |
| `GET` / `PATCH` | `/api/settings` | Réglages globaux exposés par l'UI (`openapi`, `idleTimeout`, `gatewayMemoryMax`, `logLevel`) |
| `GET` | `/api/secrets` | Lister, jamais de valeur |
| `PUT` / `DELETE` | `/api/secrets/:name` | Écrire la valeur, supprimer |
| `POST` | `/api/secrets/import-plaintext` | « Déplacer dans le Coffre » |
| `GET` / `POST` | `/api/tokens` | Lister, créer (la valeur n'est rendue qu'une fois) |
| `DELETE` | `/api/tokens/:name` | Révoquer |
| `POST` | `/api/backup/export` | Export `.age` |
| `POST` | `/api/backup/inspect` | Lire un export : noms et conflits |
| `POST` | `/api/backup/restore` | Restaurer, avec les choix |
| `GET` | `/api/openapi.json` | Document OpenAPI, s'il est activé |

- *Précision du spec* : deux routes manquent au tableau du ticket UI, alors que l'UI en a besoin pour les versions (section 8.2). Elles prennent la forme `POST /api/versions/check` (vérification à la demande) et `POST /api/versions/:registry/:package` (accepter une mise à jour, avec la version visée dans le corps). De même, `PATCH /api/settings` couvre `idleTimeout`, `gatewayMemoryMax` et `logLevel` en plus d'`openapi`.
- **Document OpenAPI** : généré par `@hono/zod-openapi` à partir des routes de `contracts` ; servi à `GET /api/openapi.json`, derrière le bearer ; 404 quand `settings.openapi` vaut `false` (le défaut). Il couvre `/api/*` et `/health`, pas `/mcp`. Aucune visionneuse embarquée : on importe l'URL dans un outil externe (Bruno, Scalar, Insomnia).

### 11.3 Écrans

L'UI existe en français et en anglais (section 11.7) ; cette section cite les textes français. En français, les états s'affichent par leur terme de la section 9.7. Six sections et un bandeau global des Problèmes :

- **Serveurs**, l'écran d'accueil.
  - **Liste** : pour chaque Serveur agrégé, l'état, la RAM, le nombre de tools, les appels en cours, le compteur de crashs, la pastille d'un Problème et « dernière erreur il y a … ». Actions par ligne : l'interrupteur activer/désactiver, Relancer, Arrêter.
  - **Mises à jour des paquets** : le panneau définit la Version par défaut (celle que lancent toutes les entrées qui citent le paquet sans version ; l'accepter ici la change pour toutes). Pour chaque paquet dont une version plus récente existe, « mettre à jour 3.2.2 → 3.3.0 ». Accepter modifie toutes les entrées qui suivent cette version. Un bouton lance la vérification à la demande. Une entrée épinglée ne reçoit aucune proposition.
  - **Ajouter** : collage d'un bloc `mcpServers` (11.4).
  - **Page de détail** : l'entrée dans son éditeur ; l'Instantané (sa définition, les tools et la date de la Découverte, ou, dans l'en-tête, « La Découverte, qui lance le serveur pour lire ses tools, a échoué : aucun tool exposé », avec la cause) ; le dernier crash, avec la fin de stderr masquée ; les Erreurs d'exécution récentes ; les appels en cours, avec pour chacun le Jeton, le tool et la durée écoulée ; Retirer, avec un dialogue de confirmation (qui liste les Profils touchés, et ne se confirme qu'une fois les Profils lus).
- **Profils** : la liste, la création (`all` refusé), la suppression, et le Profil par défaut avec son sélecteur et son interrupteur.
  - **Fiche de la liste** : une carte par Profil, avec son nom, ses membres, « N / M tools visibles » (la Sélection et le Masque appliqués ; les serveurs sans Instantané sont nommés et pas comptés), ses Problèmes, et un lien « Composer » vers `/profiles/<nom>`. La carte ne modifie rien.
  - **Page `/profiles/<nom>`** : les Problèmes du Profil ; la liste des serveurs ; à côté, les tools du serveur ouvert ou les instructions (section 7.4), avec le retour à celles que le Gateway assemble ; la suppression, avec un dialogue de confirmation. Chaque Serveur agrégé est listé une fois, les membres enregistrés d'abord : sa case le met dans le Profil, son nom ouvre ses tools, et la ligne dit « visibles / total », son mode et son état (désactivé, En échec). Un membre absent de la Config reste listé pour pouvoir être décoché, et son panneau le dit. Une dernière entrée ouvre les instructions et dit si elles sont assemblées des serveurs, écrites à la main ou trop longues. Le premier membre est ouvert à l'arrivée. Un serveur ouvert hors du Profil le dit et propose de l'ajouter. Sous 768 px, des cases puis une liste déroulante (les membres et les instructions) remplacent ce panneau. `all` n'a pas de page, la page le dit. Un nom inconnu aussi.
  - **Panneau des tools** : les tools du serveur ouvert, en liste (un interrupteur par tool) ou en matrice. Une recherche (nom exposé, nom d'origine ou description, sans tenir compte de la casse), un filtre (Tous, Visibles, Masqués, Modifiés par rapport au Profil enregistré) et deux actions en masse, Masquer et Afficher, qui ne touchent que les résultats affichés. Les tools se rangent en groupes de nature (Lecture, Écriture, Destructif, Autre), chacun avec une case à trois états qui montre ou masque tout le groupe. La nature vient de ce que le serveur déclare (`readOnlyHint`, `destructiveHint`) et, à défaut, du verbe du nom ; le groupe dit sa source (« déclaré par le serveur » ou « d'après le nom »), et un groupe qui mêle les deux la dit sur chaque tool. Les noms masqués qu'aucun switch ne montre (aucun Instantané ne les liste, ou leur serveur est en Sélection) restent listés à part, « Masqués sans switch », pour être retirés du Masque.
  - **Matrice** : l'autre présentation des mêmes tools, choisie dans les Réglages (« Ce navigateur »). Un tableau, avec une ligne par objet et une colonne par nature, où chaque tool est un bouton qui porte son action. La case à trois états d'une ligne ou d'une colonne montre ou masque ses tools affichés. L'objet et l'action viennent du nom du tool (`list_projects` : « project », « list ») ; un objet cité par un seul tool rejoint l'objet le plus proche, et ce qui reste va dans la ligne « autres ». Le nom exposé complet et la description du dernier tool survolé ou atteint au clavier s'affichent dans un cadre voisin. Mode, recherche, filtre et actions en masse sont ceux de la liste. Sous 1024 px, la page garde la liste.
  - **Mode d'un serveur** : en tête de ses tools, chaque serveur a un mode, « Tout sauf les masqués » (le Masque) ou « Seulement ceux choisis » (la Sélection), et une phrase dit ce que deviennent dans chacun les tools qu'il ajoutera plus tard. Changer de mode ne change pas les tools visibles : passer en Sélection retient les tools visibles et retire les lignes de `hide` du serveur ; revenir au Masque masque les tools que la Sélection ne retenait pas, à la place des lignes de `hide` qu'elle ignorait. Le changement de mode compte pour un changement dans le brouillon, plus un par tool dont la visibilité diffère ensuite du Profil enregistré. Sans Instantané, le mode ne se change pas : la page ne saurait pas quels tools garder. En Sélection, les interrupteurs, les cases de groupe et les actions en masse (Retenir, Écarter) écrivent `only`, jamais `hide`, et le filtre dit Retenus et Hors Sélection. Les noms retenus qu'aucun Instantané du serveur ne liste restent listés à part, « Retenus sans tool », pour être retirés. L'enregistrement réécrit telles quelles les lignes de `hide` d'un serveur en Sélection que le Profil tenait déjà (Problème `profile_hide_and_only`) et n'en écrit jamais de nouvelle.
  - **Brouillon.** Tout ce que la page change (membres, Masque, Sélection, instructions) s'accumule dans un brouillon local. Une barre collée en bas de page dit combien de changements il porte et offre Annuler (retour au Profil enregistré) et Enregistrer, un seul `PUT /api/profiles/:name` qui envoie le Profil entier avec l'`ETag` lu à l'ouverture. Sur un 412, la barre dit que le Profil a changé ailleurs, garde le brouillon et propose de relire le Profil, ce qui l'abandonne. Des instructions trop longues ne s'enregistrent pas : Enregistrer mène à leur champ. Tant que le brouillon existe, quitter la page (lien de l'app, Précédent ou Suivant, fermeture ou rechargement de l'onglet) demande confirmation.
- **Secrets** : la liste (nom, dates, entrées et en-têtes du Collecteur qui le référencent, état), l'écriture d'une valeur, la suppression avec confirmation.
- **Jetons** : la liste avec la date de dernière utilisation, la création, la révocation. Toute révocation demande une confirmation, qui nomme le Jeton, donne sa dernière utilisation et dit que les Sessions qui l'utilisent perdront l'accès ; pour le Jeton que l'UI utilise elle-même, elle ajoute que l'UI reviendra à la page de connexion. Une fois créé, la valeur du Jeton s'affiche une seule fois, en deux étapes : la valeur à mettre dans `UMCP_TOKEN`, puis la commande `claude mcp add` qui référence `${UMCP_TOKEN}` (jamais la valeur, section 14.5) et vise `/mcp` à l'origine de la page.
- **Sauvegarde** : export et restauration (section 10.6).
- **Réglages** : les réglages globaux dans un seul formulaire, le document OpenAPI (case à cocher, avec l'URL du document quand le Gateway le sert), le délai de repos, la mémoire maximale du Gateway et le niveau de journal. Sous le champ de la mémoire s'affichent les Problèmes du plafond (`gateway_memory_max_too_low`, `gateway_memory_max_ignored`, `gateway_memory_limit_failed`) tant qu'ils durent. Un seul bouton Enregistrer, qui n'envoie que les champs changés ; sans changement, rien n'est écrit et un toast le dit ; un délai ou un plafond invalide prend le focus ; un échec nomme le réglage qui n'a pas été enregistré. Sous le formulaire, la section « Ce navigateur » choisit la langue (section 11.7) et la présentation des tools d'un Profil, « Liste » (par défaut) ou « Matrice ». Ce second choix est gardé dans le `localStorage` (`umcp.tools-view`) : comme la langue, il n'entre pas dans la Config et la déconnexion le garde.

**Définitions.** Instantané, Découverte, Profil par défaut et Coffre sont définis par une phrase visible là où ils apparaissent, avec les termes de `CONTEXT.md` : la carte Instantané et l'en-tête d'un serveur dont la Découverte a échoué, le panneau des tools et la carte d'un Profil quand un serveur n'a pas d'Instantané, sous le sélecteur du Profil par défaut, sous le titre de la page Secrets et sous une valeur déjà rangée dans l'éditeur.

**Fautes et causes.** L'UI affiche dans la langue de l'écran (section 11.7) les fautes de validation (formulaire, 422, bandeau des Problèmes) et les causes d'installation et de lancement. Une faute de schéma inconnue se lit « Valeur invalide. ». Une cause inconnue est citée telle quelle. Les messages et les logs du Gateway restent en anglais.

Préchauffer et Arrêter tout n'ont pas de bouton.

### 11.4 Éditeur d'entrée

- **Ajouter** : on colle un bloc JSON, qui pré-remplit un formulaire. On ajuste, puis on enregistre. Le parsing du collage, la conversion des `${VAR}` et la détection des noms qui ressemblent à un secret vivent dans `contracts`, exécutés côté client ; le serveur revalide.
- **Le formulaire montre toutes les options**, facultatives comprises, avec leur défaut. Il suit le schéma zod partagé.
- **L'interrupteur « Activée »** est allumé quand `disabled` est absent. L'éteindre écrit `disabled: true`, l'allumer retire la clé.
- **`env` s'affiche toujours en tableau** : nom, valeur en clair ou référence `${secret:…}` avec l'état du Secret (OK, vide, absent), case « secret », et pour un secret probable en clair l'action « déplacer dans le Coffre ».
- **Une bascule fait passer le reste de l'entrée du formulaire au JSON brut**, et inversement. `env` n'apparaît jamais dans le JSON : une valeur secrète en cours de saisie ne peut pas y fuir.
- **Révéler** : l'œil ne révèle que la valeur en cours de saisie. Une fois envoyée, elle n'est jamais renvoyée, et le champ revient vide.
- **Entrée `invalid`** : elle s'ouvre dans la vue JSON, avec son erreur, et se répare depuis l'UI. Si c'est `env` lui-même qui n'est plus un objet, la réparation se fait à la main dans le fichier.
- **Collage** : une entrée sans version suit la Version par défaut ; `@^3` ou `@next` est refusé en 422 ; l'UI avertit quand des `${VAR}` figurent dans les `args`.
- **Un bloc de plusieurs entrées** donne un formulaire par entrée ; « Importer » envoie une opération par entrée, validée à part.
- **Collision de nom au collage** : pour chacune, on choisit de **remplacer** l'entrée existante (une modification, avec la vérification de conflit) ou de **renommer** l'entrée collée.
- **Pas de renommage dans l'UI en V1** : on édite le fichier, ou on retire puis réajoute l'entrée.

### 11.5 Accès

- **Le même bearer que les Sessions**, gardé dans `localStorage`. Page de connexion : on colle un Jeton, que vérifie `GET /api/whoami`. Sous le champ, « Où trouver un Jeton ? » renvoie à la valeur de `UMCP_TOKEN` après `umcp install` (clé `env` de `~/.claude/settings.json`), et à `docker compose run --rm umcp token navigateur` dans un conteneur. Le client de `contracts` l'envoie ensuite en `Authorization: Bearer`. Un 401 ramène à la page de connexion. La déconnexion efface du `localStorage` le Jeton et les erreurs vues, et garde la langue choisie (section 11.7) et la présentation des tools (section 11.3).
- **Pas de cookie** : sur `127.0.0.1`, les cookies ne sont pas isolés par port, et fuiraient vers un serveur de dev local. `localStorage` est isolé par origine, port compris.
- **CSP stricte** (`default-src 'self'`), aucun script tiers. Les balises `<style>` que sonner et Radix ajoutent sont retirées au build (`tools/build.ts`), qui échoue s'il ne trouve plus le code à retirer.
- **Exception de dev** : quand le mode live d'impeccable est injecté dans `index.html`, le build de `bun run dev` (`tools/build.ts --dev`, qui écrit `.dev/umcp`) sert la CSP ouverte par `live`, plus `style-src 'self' 'unsafe-inline'` et `img-src data:`, avec un script qui recharge la page quand le bundle change. Sans `live`, la CSP de dev est la même qu'en prod. Le build de prod échoue si `index.html` porte le script ou la CSP de `live` (`tools/live-mode.ts`).
- **Premier accès** avec `$UMCP_TOKEN` (le Jeton `claude-code`). La doc conseille de créer ensuite un Jeton `navigateur`.

### 11.6 Front

- **Servi sous `/ui/`, en routage *history*.** `Bun.serve` déclare `"/ui"` et `"/ui/*"` vers l'import HTML ; tout le reste va à `app.fetch`. wouter s'utilise avec `base="/ui"`.
- **État serveur par TanStack Query**, qui enveloppe le client de `contracts` : `refetchInterval: 2000` sur `/api/state`, pause quand l'onglet est masqué, invalidation après chaque action. Quand `boot_id` change, l'UI remet ses curseurs « vu » à zéro.
- **Composants** : Tailwind 4 et shadcn/ui (primitives Radix), copiés dans le repo. On utilise les composants `Field` de shadcn, pas `Form` : pas de react-hook-form ni d'autre bibliothèque de formulaire, mais un état contrôlé et les schémas zod partagés. Le thème clair ou sombre suit le système.
- **À vérifier au V0** :
  - la route HTML joker et ses assets marchent dans le binaire `--compile` (repli : routage par hash, `useHashLocation`) ;
  - `bun-plugin-tailwind` s'applique au build `--compile`, pas seulement au serveur de dev ;
  - les définitions de routes de `contracts` satisfont `RouteConfig` sans faire entrer `@hono/zod-openapi` dans le bundle du front ;
  - l'import HTML d'un autre paquet (`@umcp/ui/index.html`) marche sous `linker = "isolated"`, en dev comme dans le binaire.

#### Retours d'action

Une action de l'UI suit un seul cycle, porté par la brique `packages/ui/src/action.tsx` (un contexte et `useResource`), posée sur TanStack Query.

- **Horloge.** `App` reçoit, à côté de son `fetch`, un délai (300 ms par défaut), une durée minimale (400 ms) et un ordonnanceur (`setTimeout`, `clearTimeout`). La brique les lit par un contexte, et ces valeurs n'existent qu'à cet endroit. Les tests d'écran passent une horloge à 0 ms.
- **Clé de ressource.** Chaque action se rattache à une clé. Tous les contrôles qui agissent sur la même ressource se bloquent ensemble. Le reste de l'écran reste utilisable, et deux ressources peuvent agir en même temps. L'action nomme le contrôle qui l'a lancée (`label`) : la brique le garde avec l'état de la ressource, et `working(label)` désigne ce contrôle tant que l'action tourne. Quand l'action d'une autre ressource doit aussi la bloquer (la vérification des mises à jour pour chaque « Accepter », par exemple), la ressource la nomme dans `blockedBy` : elle se lit bloquée, ou en cours, tant que l'une d'elles l'est, et ses contrôles restent sous un seul `ResourceScope`.

Carte des ressources, c'est-à-dire les contrôles qui se bloquent ensemble. Un nouvel écran s'aligne sur cette table :

| Ressource | Contrôles bloqués ensemble |
|---|---|
| Un serveur | son Switch, Relancer, Arrêter, l'édition de son Entrée (Enregistrer, Déplacer dans le Coffre, champs) et son retrait |
| Les Profils | toute la section et la page `/profiles/<nom>` : création, membres, tools, instructions, enregistrement du brouillon, suppression, Profil par défaut et Switch « Actif » compris |
| Un Secret | ses boutons, son formulaire de remplacement et son dialogue de suppression |
| Un Jeton | sa révocation et son dialogue de confirmation |
| Les réglages globaux | l'enregistrement du formulaire Réglages, qui bloque tout le formulaire |
| Les mises à jour | « Vérifier » bloque tous les « Accepter » ; chaque « Accepter » ne bloque que sa ligne |

- **Cycle.** Au départ, la ressource est bloquée : les clics sont ignorés et les contrôles portent `aria-disabled`, sans changement visuel. Après le délai, ils prennent `data-pending` (style désactivé, spinner `Loader2` sur le bouton qui travaille). L'action se termine quand les requêtes qu'elle invalide ont été relues. Si l'indicateur s'est affiché, il reste au moins la durée minimale. Le résultat (toast, erreur, fermeture) et le déblocage sont publiés ensemble. Une erreur suit le même cycle qu'un succès.
- **Premier chargement.** Un écran qui charge pose `aria-busy="true"` dès le départ, affiche un spinner centré après le délai, et ne montre aucun contenu tant que les données ou l'indicateur sont là. Pas de squelette.
- **Fond.** Les rafraîchissements en arrière-plan n'affichent rien. Aucune mise à jour optimiste.
- **Boutons.** Le spinner remplace l'icône, ou se centre sur le libellé rendu invisible. Ni le libellé ni la largeur ne changent. Il porte le libellé « En cours » pour les lecteurs d'écran.
- **Switch, cases à cocher, listes.** Ils n'ont pas de spinner : un indicateur à côté d'eux décalerait la page. Le blocage est le même (`aria-disabled`, jamais `disabled`, changements ignorés, et une liste ne s'ouvre pas). Après le délai, tous les contrôles de la ressource prennent le style désactivé, mais seul celui qui a lancé l'action (`working`) porte l'indicateur, comme le bouton qui travaille. Un Switch et une case pulsent en opacité (`pending-pulse`, qui remplace l'opacité fixe), une liste montre une barre indéterminée dans le bas de sa bordure (`pending-bar`), posée en absolu dans un `span` toujours présent : rien ne bouge autour. Chaque contrôle porte un `role="status"` « En cours » en `sr-only`. Avec `prefers-reduced-motion`, la pulsation devient une opacité fixe plus basse (30 %) et la barre un trait plein. Variantes écartées au prototype : spinner dans le pouce ou à la place de la coche, emplacement réservé à droite, halo pulsant, barre sous le Switch.
- **Succès.** Un succès visible à l'écran se passe de message. Une confirmation qu'on ne verrait pas autrement passe par un toast `sonner` (le Toaster est dans la coquille). Un résultat à lire reste affiché dans la page.
- **Erreurs.** Une erreur s'affiche à côté de ce qui a échoué et y reste jusqu'à la tentative suivante ou jusqu'à ce qu'on la ferme. Une erreur qu'on ferme passe par `DismissibleAlert`, dont le bouton nomme ce qui a échoué. Celles qui concernent tout le Gateway passent par le bandeau.
- **Accessibilité.** Les erreurs locales sont des `Alert`, ou un message sous leur champ (`FieldError`), avec `role="alert"`, donc annoncées dès leur apparition. La région live du Toaster annonce les toasts. Le spinner porte le libellé « En cours », et les Switch, cases et listes portent un `role="status"` en `sr-only`.
- **Envoi d'un formulaire.** Une saisie vide ou invalide n'éteint jamais le bouton d'envoi : l'envoi mène au premier champ en erreur. La règle complète est dans `docs/design.md`, « Envoi d'un formulaire ».
- **Arrivée sur une page.** Le défilement et le focus suivent `docs/design.md`, « Arrivée sur une page ». La position quittée est gardée par entrée de l'historique, et dans `sessionStorage` le temps d'un rechargement.
- **Formulaires et dialogues.** Pendant l'envoi, les champs, « Annuler », Échap et le clic sur le fond sont bloqués.
- **Tests de timing.** Ils passent par `App`, avec un `fetch` qui retient les réponses et un ordonnanceur factice, sans faux timers globaux.

### 11.7 Langue

Toute l'UI existe en français et en anglais, dates comprises. Les commandes à copier et les valeurs techniques sont les mêmes dans les deux langues.

- **Catalogue.** `packages/ui/src/i18n` contient un objet TypeScript par langue, avec un fichier par domaine et par langue (`fr/login.tsx`, `en/login.tsx`), sans bibliothèque. Le français fixe la forme et l'anglais est typé d'après lui : une clé absente ou en trop échoue au typecheck. Les termes anglais du domaine sont ceux de la table de la section 3.4.
- **Ajouter un texte.** La phrase s'écrit dans le fichier de son domaine, dans `fr/` puis dans `en/`, et le composant la lit par `useTexts`. Le lint refuse un texte écrit en dur dans `packages/ui/src`, hors de `i18n` et des tests (`umcp-ui/no-raw-text`, section 4.3) : tout mot dans le contenu JSX, listes rendues par `map` ou `join` comprises, dans un attribut qui porte un texte (`aria-label`, `title`, `label`, `error`…) ou en premier argument d'un toast, et partout ailleurs une chaîne accentuée ou qui commence par une majuscule comme un mot ou une phrase. Une commande, une clé ou un chemin affiché se met dans `<code>`, que la règle laisse passer, comme le nom `umcp`, un identifiant en `placeholder` (`agent-ci`) et le message d'une `Error`. Elle laisse aussi passer une chaîne qui sert à comparer ou à chercher (`===`, `case`, `startsWith`, `get`…), une clé d'objet, le motif d'une `RegExp` et le nom d'une police (`family`). Des mots en minuscules et sans accent, ou un sigle en capitales, écrits hors de ces endroits, ressemblent à une clé ou à une liste de classes CSS : la règle ne les voit pas, la revue s'en charge.
- **Phrases.** Un texte est une phrase entière. S'il contient une valeur ou un compte, c'est une fonction. Les pluriels passent par `Intl.PluralRules` (`i18n/plural.ts`), avec un cas « zéro » facultatif pour les phrases en « aucun » : zéro est au singulier en français et au pluriel en anglais.
- **Lecture.** Les composants lisent le catalogue par le hook `useTexts`, les fonctions pures le reçoivent en argument. Aucun texte n'est lu au chargement d'un module. Un état garde la cause d'une erreur, pas son texte, pour qu'un message affiché change de langue.
- **Textes reçus.** Le Gateway écrit en anglais, et `contracts` écrit en français les refus d'un collage et les fautes de l'éditeur. L'UI les reconnaît à leur forme (`fault-text.ts`, `problem-text.ts`, `runtime-error-text.ts`) et les rend dans la langue choisie.
- **Choix.** Sans choix enregistré, la première langue de `navigator.languages` que l'UI connaît l'emporte (`fr-CA` compte pour le français), et l'anglais à défaut. Rien n'est alors écrit. Un choix explicite est gardé dans le `localStorage` (`umcp.language`), pour ce navigateur seulement : il n'entre pas dans la Config, et la déconnexion le garde. Une valeur inconnue est ignorée, et avec un stockage bloqué le choix vaut jusqu'au rechargement. L'attribut `lang` de la page suit la langue.
- **Où choisir.** Sous la carte de connexion, deux boutons « Français » et « English », celui de la langue active enfoncé et souligné. Dans les Réglages, une liste, appliquée dès le choix, sans « Enregistrer », et affichée même quand les réglages du Gateway ne se chargent pas.

## 12. Serveur maison et Module fs

### 12.1 Structure d'un Module

- Un Module enveloppe une API interne. Il tourne comme un Serveur agrégé à part (`umcp modules <module>`), dont l'entrée porte son nom. Ses tools portent le préfixe `<api>_`, en `snake_case` sur le modèle `<api>_<verbe>_<objet>`.
- **Config** : par variables d'env `<API>_*`, injectées par le Gateway comme pour n'importe quel serveur. Convention : `<API>_BASE_URL` et `<API>_API_KEY`. Il n'y a qu'un seul chemin de credentials, celui des serveurs tiers.
- `registry.ts` déclare chaque Module connu (nom, variables requises), lu par le Gateway pour détecter `config_missing` avant le lancement.
- **Schémas propres** : un Module décrit lui-même, en zod, les entrées et sorties HTTP qu'il consomme, en ne déclarant que les champs qu'il lit, en parsing tolérant. Il ne dépend jamais du code de son API. Si l'API publie un document OpenAPI, ses schémas peuvent en être générés **au build**, jamais à l'exécution : `scripts/gen-schemas.ts` régénère un `schemas.gen.ts` commité, depuis un `snapshot.json` commité. Les `inputSchema` des tools restent écrits à la main.
- **Sortie façonnée, jamais brute** : les arguments sont validés par l'`inputSchema` ; la réponse est parsée par le schéma du Module, ce qui retire les champs non déclarés ; le tool renvoie un `structuredContent` conforme à un `outputSchema` déclaré, plus un `content` texte qui reprend le même JSON.
- Le Module ne vérifie pas sa clé au démarrage et ne retente rien.

### 12.2 Helper HTTP commun

Un seul helper fait l'appel et classe l'issue :

| Issue | Résultat |
| --- | --- |
| Erreur réseau, DNS, TLS, timeout | `unreachable` |
| 401 | `auth_rejected` |
| 5xx | `upstream_error` |
| Autre 4xx | erreur métier, Session seulement |
| 2xx hors schéma | `contract_mismatch` |
| 2xx conforme | donnée typée |

Chaque Module le configure sur trois points : l'auth (nom du header et variable source), l'extraction du code métier d'un 4xx, et le timeout (15 s par défaut). Le helper émet lui-même les notifications d'alerte. Aucun retry.

- **Trace** (V1.3) : quand le `_meta` de l'appel porte un `traceparent` bien formé, le helper l'ajoute en en-tête à chaque requête HTTP faite pendant cet appel, avec le `tracestate` s'il y en a un. L'API qui trace ses requêtes apparaît alors dans la trace de l'appel. Le contexte suit l'appel par `AsyncLocalStorage`, donc deux appels simultanés ne se mélangent pas, et les tools n'ont rien à passer. Un `tracestate` qui ne tient pas dans un en-tête (saut de ligne, caractère non ASCII) est écarté, et la requête part quand même. Sans `traceparent`, aucun en-tête n'est ajouté.

### 12.3 Codes d'erreur communs

Cinq codes communs à tous les Modules ; seuls les codes métier sont propres à chaque API.

| Situation | Détecté par | Comportement |
| --- | --- | --- |
| Variable **absente** de l'entrée | le Gateway | Module désactivé volontairement : variable non transmise, pas d'alerte |
| Variable déclarée mais vide, ou Secret introuvable | le Gateway, avant tout lancement | `config_missing` : état `config_missing`, Problème |
| `401` de l'API | le Module | `auth_rejected` |
| Erreur réseau | le Module | `unreachable` |
| `5xx` de l'API | le Module | `upstream_error` |
| 2xx hors schéma | le Module | `contract_mismatch` |
| Erreur métier (`404`, `drive_ambiguous_path`, `unconfigured`…) | le Module | Session seulement : `isError`, avec le code de l'API recopié tel quel |

Pour `auth_rejected`, `unreachable`, `upstream_error` et `contract_mismatch`, le tool renvoie `isError: true` **et** le Module émet une `notifications/message` de niveau `error`, avec `data: { module, reason }` (plus `tool` pour `contract_mismatch`, et `trace_id` quand l'appel a une trace). Le Gateway en fait une Erreur d'exécution. Le message de `contract_mismatch` nomme le chemin du champ fautif sans recopier la réponse brute ; un champ **ajouté** upstream ne déclenche rien.

### 12.4 Module fs (pilote)

- **API** : une API HTTP de fichiers en lecture seule, exposée derrière un proxy. `FS_BASE_URL` vise `https://<hôte>/api` (nginx retire le préfixe `/api`, donc les routes restent `/fs/:driveId/…`).
- **Auth Machine Access** : header `x-api-key` ← `FS_API_KEY`, la clé `API_KEY` du serveur. Statique, sans expiration. Conséquence assumée : le Module voit le Drive `local`, et les Linked Drives du `User` de la clé API (pas ceux du compte de l'opérateur).
- **Lecture seule** : tous les tools portent `readOnlyHint: true`.
- **Code métier** : le champ `code` du body d'un 4xx ; s'il manque, `http_<statut>`.

| Tool | Route | Ce qu'il valide |
| --- | --- | --- |
| `fs_list_directory` `{ driveId = "local", path }` | `GET /fs/:driveId/list-directory/<path>` | L'encodage d'un `path` qui contient des `/` |
| `fs_search` `{ driveId = "local", search, fromPath?, limit?, includeDirectories? }` | `search-fs`, entrée dans le body | Une route sans chemin, le cas d'usage agent le plus réaliste |

- `driveId` est facultatif (`local` par défaut), pour que les tools restent valables quand une auth verra les Linked Drives.
- Exemple de sortie : `fs_list_directory` renvoie `files` (nom, chemin, type, taille, date de modification), `total` et `page`, et laisse tomber `unreadableCount`, `totalPages` et les métadonnées du front. *Laissé à l'implémentation* : la liste exacte des champs de chaque tool, tranchée en écrivant le Module.
- L'API ne publie pas d'OpenAPI aujourd'hui : les schémas sont écrits à la main.
- Les instructions du Module sont écrites par lui. *Laissé à l'implémentation* : leur texte.

## 13. Observabilité

- **Destination et format** : une ligne JSON par événement sur stdout, que systemd transmet à journald. Le niveau passe par le préfixe `<N>` (`<3>` error, `<4>` warn, `<6>` info, `<7>` debug), que journald retire. Lecture : `journalctl --user -u umcp -o cat | jq`. Rétention : celle de journald par défaut. `umcp serve --log-format=pretty` est réservé au dev.
- **Niveaux** : `error`, `warn`, `info`, `debug`, `info` par défaut, réglé par `settings.logLevel` et rechargé à chaud. Pas de niveau par serveur en V1.
- **Règle pour classer tout nouvel événement** :
  - `error` : quelque chose est cassé et attend une action humaine, ou le Gateway ne rend plus un service (crash, serveur En échec, Config illisible, installation ratée, erreur interne) ;
  - `warn` : le service continue mais il est dégradé, ou une requête a échoué ou a été refusée pour une cause qui ne tient pas à l'appelant (Problème apparu, Erreur d'exécution, entrée écartée, Jeton refusé, `Host`/`Origin` interdit, lignes de stderr abandonnées, `tool.call` en `protocol_error` ou `gateway_error`) ;
  - `info` : un changement d'état du Gateway ou d'un serveur, ou une action qui modifie quelque chose (démarrage et arrêt avec la raison, Découverte, rechargement, Problème résolu, écriture de l'UI, Secret ou Jeton créé, modifié ou révoqué avec son nom seulement, sauvegarde, version proposée), et chaque `tool.call` en `ok`, `tool_error`, `input_required`, `confirmation_refused` ou `cancelled`. En usage normal, quelques lignes par minute hors appels ;
  - `debug` : le trafic qui se répète (polling `/api/state`, `ping`, `tools/list`, `subscriptions/listen`, requêtes HTTP de l'UI et de l'API, `tool.call.start`), et ce qui ne sert qu'à déboguer.
  - Ni l'ouverture ni la fermeture d'une Session ne sont journalisées.
- **Appel de tool** : une ligne `tool.call` à la fin de l'appel, avec `ts`, `level`, `event`, `requestId`, `token`, `session` (s'il existe), `profile`, `tool` (Nom exposé), `server`, `durationMs`, `outcome` (`ok`, `tool_error`, `input_required`, `confirmation_refused`, `cancelled`, `protocol_error`, `gateway_error`), `errorCode` (`timeout`, `server_failed`, `config_missing`, `crashed`, `unknown_tool`, `confirmation_required`, ou un code commun d'un Module), `argsBytes` et `resultBytes`. Export allumé, elle porte aussi `traceId` et `spanId`, comme `tool.call.start` et `tool.call.result`.
- **Span d'un appel** (V1.3) : avec `settings.otel.endpoint`, chaque `tools/call` donne un span `SERVER` nommé `tools/call <Nom exposé>`, qui couvre la durée de l'appel. Ses attributs sont les champs de la ligne `tool.call` sous leurs noms, sans `ts`, `level`, `event`, `traceId` ni `spanId`, masqués comme elle. Son statut est en erreur pour `tool_error`, `protocol_error` et `gateway_error`. Quand le `_meta` de la requête de la Session porte un `traceparent` valide (SEP-414), le span continue cette trace avec ce parent. Sinon, une nouvelle trace commence. Le span part même si la Session dit ne pas échantillonner, et quel que soit `settings.logLevel`. Export éteint, aucun span n'est créé et les lignes n'ont pas ces deux champs. Le Gateway transmet cette trace au Serveur agrégé (section 5.2). Une ligne `server.message` dont les données portent un `trace_id` (32 chiffres hexadécimaux) le reprend comme champ : c'est le cas des alertes d'un Module écrites pendant un appel. Une ligne de stderr d'un Serveur agrégé n'est rattachée à aucun appel, sauf si le serveur écrit lui-même ces champs.
- **Payloads** : par défaut, seule leur taille. `umcp serve --log-payloads` les journalise en `debug`, masqués et tronqués à 4 Kio ; tant qu'il est actif, le Problème « Payloads journalisés » reste levé. L'unit installée ne passe jamais ce drapeau.
- **Stderr des Serveurs agrégés** : relié par un pipe et réémis à raison d'une ligne de log par ligne, en `info`, avec `server` et `source: "stderr"`, masqué et tronqué à 4 Kio. Limite : 200 lignes par 10 s et par serveur ; au-delà, un `warn` donne le nombre de lignes abandonnées. Une ligne JSON qui porte un `level` (celles des Modules) est réémise avec ses champs et son niveau, plus `server`. La fin de stderr gardée après un crash est un tampon à part.
- **Masquage** : le logger est le seul point de sortie des lignes, et masque chaque valeur du Coffre (section 10.5) avant l'écriture. Le nom et les attributs d'un span passent par le même masque avant d'entrer dans la file d'export.
- **Logger** : maison, une centaine de lignes, écriture synchrone sur stdout. Les Modules l'emploient aussi.
- L'historique des appels reste dans le journal : pas d'écran « Activité » dans l'UI.
- **Export OTLP** (V1.3, section 15.5) : avec `settings.otel.endpoint`, chaque ligne écrite sur stdout part aussi au Collecteur, payloads de `--log-payloads` compris. L'export se branche derrière le logger, après le niveau et le masquage. Un enregistrement porte la date de la ligne, son niveau (`SeverityNumber` et `SeverityText`), `event` en corps, et tous les champs sous leurs noms actuels, `event` compris. `traceId` et `spanId` remplissent en plus les champs de trace de l'enregistrement. La ressource porte `service.name=umcp`, `service.version` et `host.name`. Le SDK OpenTelemetry est chargé par un `import()` au premier envoi : export éteint, il ne l'est pas.
- **Côté Collecteur** : la traduction des champs vers les conventions d'OpenTelemetry, la table de correspondance, les données sensibles et un exemple de configuration sont dans [`docs/otel.md`](otel.md).
- **File d'export** : une pour les lignes, une pour les spans, avec les mêmes règles, écrites ici pour les lignes. 2 048 lignes au plus, en mémoire. Pleine, elle perd les plus anciennes. Le `BatchLogRecordProcessor` du SDK jette au contraire les nouvelles : la file est donc la nôtre, devant l'exportateur. Les lignes partent par lots de 512 au plus, une seconde après la première, un envoi à la fois, borné à 3 s. Un lot dont l'envoi échoue reprend sa place en tête et repart 5 s plus tard, sauf si le Collecteur a répondu par un refus, qui se répéterait. Ni un appel de tool ni l'écriture sur stdout n'attendent le Collecteur. À l'arrêt, le Gateway envoie ce qui reste pendant 2 s au plus (section 14.2). L'export démarre une fois la Config lue et le Coffre ouvert, et les lignes écrites avant partent avec les autres.
- **Collecteur injoignable** : un envoi de lignes ou de spans raté, une fois épuisées les reprises du SDK dans ses 3 s, lève le Problème et écrit une ligne `warn` (`otel.unreachable`, avec `endpoint` et `cause`). Les deux files partagent ce Problème et ses lignes. L'adresse montrée ne porte jamais les identifiants que l'URL contiendrait. Les échecs suivants, d'une file ou de l'autre, mettent à jour la cause sans écrire de ligne. Le Problème part quand le dernier envoi de chaque file est passé, avec une ligne `info` (`otel.reachable`) qui porte `lost_lines` et `lost_spans` : ce que les files pleines ont chassé et les lots refusés, depuis le dernier envoi réussi de chaque file avant la panne. Une file dont le lot a été refusé n'a plus rien à renvoyer, et le Problème attend alors sa prochaine ligne ou son prochain appel de tool. Retirer `settings.otel` retire le Problème sans ligne. Changer `endpoint` ou `headers` le laisse jusqu'au premier envoi que prend le nouveau réglage, quelle que soit la file. Les messages du SDK passent par le logger (`otel.sdk`), en `error` pour ses erreurs et en `debug` pour le reste.

## 14. Déploiement local (livrable 5)

### 14.1 Port

**7337, sur `127.0.0.1`.** Hors de la plage éphémère du noyau (32768 à 60999) et des ports de dev courants (3000, 4317/4318, 5173, 8080, 9090). C'est la valeur par défaut du binaire ; l'unit l'écrit quand même dans `ExecStart=`. Si le port est occupé, le binaire sort en erreur, et la limite de démarrage de systemd coupe la boucle de relance.

### 14.2 Unit

`~/.config/systemd/user/umcp.service`, embarquée dans le binaire (`packages/cli/src/commands/install/umcp.service`) :

```ini
[Unit]
Description=Gateway MCP universel

[Service]
Type=exec
WatchdogSec=30s
NotifyAccess=all
ExecStart=%h/.local/bin/umcp serve --port 7337
LoadCredentialEncrypted=universal-mcp-key
Delegate=yes
DelegateSubgroup=gateway
KillMode=mixed
Restart=on-failure
RestartSec=1s
TimeoutStopSec=20s

# Sandboxing. Every Aggregated Server is a child of the Gateway and inherits it.
# Only directives that a --user service really applies are kept (a user manager
# has no CAP_SYS_ADMIN: it builds the mount namespace in a user namespace).
# Left out on purpose:
#   CapabilityBoundingSet=, AmbientCapabilities=: dropping any capability makes
#     /proc/<pid>/smaps_rollup unreadable, and the RAM measure (spec 9.1) with it.
#   ProtectControlGroups=: it makes /sys/fs/cgroup read-only, and the Gateway
#     creates one sub-cgroup per server there (Delegate=).
#   ProcSubset=pid: node and uv read /proc/meminfo and /proc/cpuinfo.
#   MemoryDenyWriteExecute=: Bun and node JIT need writable executable memory.
#   RestrictNamespaces=: docker and browser-based servers create namespaces.
# No new privileges through setuid binaries or file capabilities.
NoNewPrivileges=yes
# The whole file system is read-only, except the ReadWritePaths= below. strict leaves
# /home, /root and /run/user to ProtectHome=: read-only keeps them readable, so servers
# still read their CLIs' config and credentials in the home, and refuses their writes.
ProtectSystem=strict
ProtectHome=read-only
# Private /tmp and /var/tmp, and a minimal /dev: no hardware for a child.
PrivateTmp=yes
PrivateDevices=yes
# Other users' processes are hidden from /proc. Own children stay readable.
ProtectProc=invisible
# Kernel knobs, logs and modules are out of reach.
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectKernelLogs=yes
ProtectClock=yes
ProtectHostname=yes
LockPersonality=yes
RestrictRealtime=yes
RestrictSUIDSGID=yes
SystemCallArchitectures=native
# Files made by the Gateway and its children are private to the user.
UMask=0077
# State dir: $XDG_STATE_HOME/universal-mcp (Snapshots, server state). systemd 254 and
# later make it here; older user managers map StateDirectory= to $XDG_CONFIG_HOME, so
# the ReadWritePaths= line below keeps it writable on those too.
StateDirectory=universal-mcp
# What the Gateway and its servers write. `umcp install` creates each of them before
# it starts the unit: a path missing at start is skipped ("-"), and its read-only
# parent would keep anyone from creating it later.
#   Config, Vault, state, managed runtimes and packages with their npm and uv caches
#   heroku CLI (cache, config, REPL history and state, two files at the root of the
#   home), docker CLI contexts, mongodb-mcp-server (logs, exports)
# Nothing the user's own shell executes from is listed (~/.npm, ~/.cache/uv,
# ~/.local/share/uv, ~/.local/share/heroku, ~/.docker/cli-plugins, ~/.docker/config.json):
# a server writing there would run its code outside the sandbox at the next command.
ReadWritePaths=-%h/.config/universal-mcp
ReadWritePaths=-%h/.local/share/universal-mcp
ReadWritePaths=-%h/.local/state/universal-mcp
ReadWritePaths=-%h/.cache/heroku
ReadWritePaths=-%h/.config/heroku
ReadWritePaths=-%h/.heroku_repl_history
ReadWritePaths=-%h/.heroku_repl_state
ReadWritePaths=-%h/.docker/contexts
ReadWritePaths=-%h/.mongodb/mongodb-mcp

[Install]
WantedBy=default.target
```

- **`Type=exec` et `WatchdogSec=30s`** : systemd relance un Gateway figé. Bun n'a pas de `sd_notify` et ne sait pas écrire sur un socket Unix en datagramme. La méthode `watchdog.notify()` de `Platform` lance donc `systemd-notify WATCHDOG=1`, avec `$NOTIFY_SOCKET` dans son environnement. Ce processus enfant n'est pas le MainPID : l'unit pose `NotifyAccess=all`, qui accepte tout processus de son cgroup, sous-cgroup `gateway` compris. Un essai avec `systemd-run --user -p WatchdogSec=4 -p NotifyAccess=all` a confirmé qu'un envoi régulier garde l'unit en vie et qu'un arrêt des envois la fait tuer par `SIGABRT`, puis relancer par `Restart=on-failure`. La piste suivante, une unit `umcp-watchdog.timer` qui interroge `/health`, n'a pas été nécessaire.
- **Le Gateway envoie `WATCHDOG=1` toutes les `WatchdogSec/2`**, soit 15 s, depuis un timer de la boucle principale (`Platform.setTimer`), dès le début de `start`. Une boucle bloquée n'arme plus rien et n'envoie plus rien : systemd relance après 30 s. Le Gateway n'envoie qu'avec `$WATCHDOG_USEC` et `$NOTIFY_SOCKET` définis, et `$WATCHDOG_PID` égal à son pid quand il l'est. Hors systemd (dev, CI, groupe de process, launchd, Docker), `watchdog.intervalMs` est indéfini : aucun timer, aucun envoi, aucune erreur. Un envoi qui échoue est un battement manqué, jamais une exception.
- **Mise à jour** : `umcp install` réécrit l'unit et relance le service s'il tourne (14.4), ce qui apporte le watchdog aux installations existantes.
- **`TimeoutStopSec=20s`** : 10 s de vidage, ~4 s pour la séquence d'arrêt menée en parallèle, puis jusqu'à 5 s pour les derniers envois au Collecteur (section 13), et une marge.
- **Sandboxing** : `systemd-analyze --user security umcp` passe de 9.2 (UNSAFE) à 6.4 (MEDIUM) sur l'unit seule, mesuré hors ligne avec systemd 262. Le sandboxing s'applique aussi aux enfants, donc aux Serveurs agrégés. Seules les directives qu'un service `--user` applique sans CAP_SYS_ADMIN sont retenues : le manager d'utilisateur monte les espaces de noms dans un espace de noms utilisateur. Chacune est justifiée en commentaire dans l'unit.
- **Hors de l'unit, volontairement** : `CapabilityBoundingSet=` et `AmbientCapabilities=` (retirer une capability rend `/proc/<pid>/smaps_rollup` illisible, donc la mesure de RAM de la section 9.1), `ProtectControlGroups=` (le Gateway crée un sous-cgroup par serveur), `ProcSubset=pid`, `MemoryDenyWriteExecute=` et `RestrictNamespaces=`.
- **Dossiers en écriture** : `ProtectSystem=strict` rend le système en lecture seule, mais laisse `/home`, `/root` et `/run/user` à `ProtectHome=`. Sans `ProtectHome=read-only`, tout le home restait en écriture pour les serveurs. En lecture seule, le home se lit encore : les serveurs y trouvent la configuration et les identifiants de leurs CLI. Restent écrits : `~/.config/universal-mcp` (Config), `~/.local/share/universal-mcp` (Coffre, runtimes et paquets gérés, Python géré, caches npm et uv des installations, section 8.4), `~/.local/state/universal-mcp` (Snapshots), `~/.cache/heroku`, `~/.config/heroku`, `~/.heroku_repl_history` et `~/.heroku_repl_state` (deux fichiers que le REPL de heroku-mcp-server écrit sur place, à la racine du home : sans eux, chaque appel d'un tool `heroku_*` reste sans réponse), `~/.docker/contexts` et `~/.mongodb/mongodb-mcp` (journaux et exports de mongodb-mcp-server). `StateDirectory=` ne suffit pas pour l'état : avant systemd 254, un manager d'utilisateur le place sous `$XDG_CONFIG_HOME`, d'où sa ligne `ReadWritePaths=`. `umcp install` crée chacun de ces dossiers, et les deux fichiers vides s'ils manquent, avant de démarrer l'unit : systemd ignore une ligne `-` dont le chemin manque, et son parent en lecture seule empêche ensuite de le créer. Un dossier supprimé après coup revient au prochain `umcp install`. Les chemins par défaut sont écrits en dur : une Config qui déplace les `XDG_*` demande d'ajuster l'unit. Un serveur qui écrit ailleurs dans le home échoue en lecture seule : on ajoute un `ReadWritePaths=`.
- **Dossiers d'où le shell exécute** : `~/.npm`, `~/.cache/uv`, `~/.local/share/uv`, `~/.local/share/heroku`, `~/.docker/cli-plugins` et `~/.docker/config.json` restent en lecture seule. Un serveur qui y écrirait ferait tourner son code hors du sandbox à la prochaine commande `npx`, `uvx`, `heroku` ou `docker` tapée par l'utilisateur. Une entrée lancée avec son wrapper (section 8.1) a donc besoin d'un `ReadWritePaths=` ajouté à la main (`~/.npm/_npx` pour npx, `~/.cache/uv` pour uvx), qui rouvre cette porte.
- **Fuites connues** : le sandbox protège le système de fichiers, pas plus. Un serveur qui atteint le socket docker lance un conteneur qui monte le home en écriture. Un contexte réécrit dans `~/.docker/contexts` change le démon que vise le `docker` de l'utilisateur.
- **`PrivateTmp=yes`** : le `/tmp` du Gateway est privé. Un serveur docker qui monte un chemin de `/tmp` (`-v /tmp/x:/x`) le résout côté dockerd, donc sur le `/tmp` de l'hôte.
- **Mise à jour** : `umcp install` réécrit l'unit puis redémarre le Gateway (section 14.4) : une unit déjà installée reçoit le sandboxing sans autre geste.
- **Pas de `MemoryMax=` ni de `MemoryHigh=`** : l'unit couvrirait aussi les Serveurs agrégés. Le filet de 1 Gio est écrit par le Gateway sur sa seule feuille `gateway` (section 9.11).
- **Logs** : stdout et stderr vont à journald (section 13).
- **Redémarrage** : `Restart=on-failure`, `RestartSec=1s` (section 9.10).

### 14.3 Démarrage

À l'ouverture de session par défaut (`Linger=no`, `WantedBy=default.target`). `umcp install --at-boot` lance `loginctl enable-linger`, qui n'exige pas root pour son propre compte, et le Gateway démarre alors au boot. `uninstall` ne désactive jamais le linger, dont d'autres units peuvent dépendre.

### 14.4 `umcp install` et `umcp uninstall`

Sous Linux, `umcp install` lit d'abord la version de systemd par `systemctl --version`. En dessous de 256, sans `systemctl` ou sans version lisible, il s'arrête avant d'écrire quoi que ce soit et renvoie à [docker.md](docker.md) : l'étape 3 ou 7 échouerait, une fois le binaire et l'unit en place. `uninstall` ne fait pas ce contrôle.

Ensuite, dans l'ordre :

1. copier le binaire dans `~/.local/bin/umcp`, par renommage atomique ;
2. écrire l'unit ;
3. générer la clé maître et la sceller dans `~/.config/credstore.encrypted/universal-mcp-key` avec `systemd-creds --user encrypt`, **seulement si elle manque** : la régénérer rendrait le Coffre illisible ;
4. créer le Jeton `claude-code` s'il manque, l'afficher une seule fois et le ranger selon `--token-to` (14.5) ;
5. écrire une Config vide si elle manque ;
6. lancer `claude mcp add` (14.6), sauf avec `--no-claude` ;
7. `daemon-reload`, puis `enable --now`, ou `restart` si le Gateway tourne déjà.

Relancer `install` sert de mise à jour. `umcp uninstall` arrête et retire l'unit et le binaire, mais garde la Config, le Coffre, la clé et l'état ; `--purge` efface tout, après confirmation. En V1, le binaire sort de `bun run build` dans le repo, sans paquet (AUR, releases). Depuis la V1.7, les releases GitHub portent aussi les binaires (section 15.9).

*Précision du spec* : à l'étape 4, `install` écrit l'empreinte du Jeton dans le Coffre, donc a besoin de la clé maître hors du service. Il la déchiffre avec `systemd-creds --user decrypt`, par le fournisseur de `platform`.

### 14.5 Le jeton côté client

L'entrée porte toujours `Authorization: Bearer ${UMCP_TOKEN}` ; Claude Code expanse la variable quelle que soit sa source. `--token-to` choisit où `install` l'écrit :

- `settings` (défaut) : `env.UMCP_TOKEN` dans `~/.claude/settings.json`, sans toucher aux autres clés. Le jeton reste propre à l'Agent, vaut pour tout lancement (VS Code, terminal, SSH) et ne demande pas de reconnexion.
- `environment.d` : `~/.config/environment.d/50-universal-mcp.conf`, en `0600`. Toute la session graphique en hérite, Codex compris, après une reconnexion.
- `stdout` : affiché une fois, rien n'est écrit.

Le jeton en clair dans l'entrée de `~/.claude.json` est exclu.

### 14.6 `claude mcp add`

`install` le lance si `claude` est dans le `PATH` et qu'aucune entrée `umcp` n'existe, et l'affiche sinon :

```sh
claude mcp add --transport http --scope user umcp http://127.0.0.1:7337/mcp \
  --header 'Authorization: Bearer ${UMCP_TOKEN}'
```

Les guillemets simples empêchent le shell d'expanser la variable. Un bearer configuré empêche aussi Claude Code de tenter une découverte OAuth sur un 401.

### 14.7 Doc de branchement

`docs/branchement.md` s'écrit avec la V1. Son plan :

1. l'installation et ses drapeaux (`--at-boot`, `--token-to`, `--no-claude`) ;
2. l'entrée user, et les sources possibles de `UMCP_TOKEN` ;
3. le choix du Profil par projet : une entrée `local` du même nom `umcp`, vers `/mcp/<profil>` (section 7.6) ;
4. brancher un autre Agent : créer un Jeton dans l'UI, puis la même entrée avec ce jeton ;
5. retirer de `~/.claude.json` et des `.mcp.json` les entrées stdio que le Gateway reprend ;
6. renommer une entrée renomme ses tools : reprendre les règles de permission `mcp__umcp__<entrée>_*` ;
7. l'exploitation : `systemctl --user status|restart umcp`, `journalctl --user -u umcp -f`, la mise à jour par `install`, `uninstall`, `loginctl enable-linger` ;
8. docker : prérequis du poste pour les entrées qui le lancent, hors de la sous-cgroup du serveur, mais `memoryMax` s'y applique en `-m` et `/health` lit la cgroup du conteneur (section 8.8) ;
9. le repli si Claude Code n'envoie pas de `progressToken` : relever `CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT`.

### 14.8 launchd et Docker (V1.1)

Pas de plist ni de Dockerfile dans ce spec, seulement les écarts à la V1 :

- **launchd** : la clé maître vient du Keychain (`Bun.secrets`) ; l'isolation passe par le groupe de process (déjà le repli de la V1) ; `RunAtLoad` et `KeepAlive`.
  - Réalisé : `tools/build.ts` produit aussi `dist/umcp-darwin-arm64`. `umcp install` écrit `~/Library/LaunchAgents/dev.universal-mcp.umcp.plist` et la charge par `launchctl bootstrap` ; `umcp uninstall` la décharge et la retire (`--purge` supprime aussi l'item du Keychain). La plist pose `UMCP_KEY_SOURCE=keychain` : le service lit la clé dans l'item `universal-mcp/universal-mcp-key` par `Platform.masterKey`, et `install` la crée par `Platform.keychainMasterKey`. Sans `/proc`, `/health` omet `memory.gateway_pss_mib`. `--at-boot` et `--token-to environment.d` n'existent pas sur macOS.
- **Docker** : la clé vient d'un secret monté ; node et uv se téléchargent dans le conteneur ; les entrées lancées par `docker` exigent le socket docker monté, faute de quoi elles sont inutilisables.

Le `Dockerfile` et le `compose.yaml` sont à la racine, et [docker.md](docker.md) les décrit. Le compose tire l'image publiée (section 15.9) ; `compose.build.yaml` la construit depuis les sources. Quatre choix :

- **Clé maître** : `UMCP_MASTER_KEY_FILE` désigne le fichier du secret monté. Le fournisseur le lit sans jamais le créer.
- **Premier Jeton** : `umcp install` ne tourne pas dans le conteneur. `umcp token <nom>` crée un Jeton hors ligne dans le Coffre, avec la clé que lit le Gateway, et l'affiche une fois. Le compose le lance par `docker compose run --rm umcp token claude-code`, avant le premier `up`.
- **Adresse** : dans le conteneur, `umcp serve --host 0.0.0.0` écoute sur toutes les interfaces. La garde `Host`/`Origin` ne change pas, et le compose publie le port sur le `127.0.0.1` de l'hôte seulement, sous le même numéro dedans et dehors.
- **Socket** : quand `UMCP_DOCKER_SOCKET` est posé (l'image le pose), une entrée dont la commande est `docker` passe en échec dès son lancement si ce socket est absent, avec un Problème qui dit quoi monter.

## 15. Jalons (livrable 6)

Neuf jalons : V0, V1, puis V1.1 à V1.7. Les V1.x ont chacune leur milestone sur GitHub. **La V2 de l'idée de départ disparaît** : son contenu (Profils, lazy-load) est passé en V1, qui couvre tout le périmètre. Les V1.x dépendent toutes de la V1, mais pas les unes des autres : leur numéro dit ce qui est prévu, elles peuvent sortir dans n'importe quel ordre.

### 15.1 V0 : tracer bullet

La V0 traverse toutes les couches en version mince. Ses vérifications tournent contre le vrai binaire et la vraie chaîne de build, que la plupart concernent.

**Contenu**

- Le monorepo avec ses sept paquets (section 3).
- `umcp serve --port`, compilé par `--compile`, sur `127.0.0.1:7337`, avec la garde `Host`/`Origin` et **un bearer unique lu dans l'env**. Les Jetons nommés arrivent en V1.
- La Config JSONC lue au démarrage et validée par le zod de `contracts`. Pas de rechargement à chaud, pas d'écriture.
- Un seul Serveur agrégé, `mongo`, en lecture seule, avec une seule connexion (un cluster de dev si possible). **Provisoire** : le Coffre étant hors V0, l'URI est en clair dans l'`env` de l'entrée ; la Config du poste est en mode 600 et jamais commitée. Le serveur se lance au démarrage du Gateway, tel qu'écrit (`npx -y mongodb-mcp-server@3.2.2`, wrapper compris). Il est relayé sous son Nom exposé, dans les deux révisions du protocole.
- `/mcp` seul, sans Profils, et un `/health` minimal.
- Le logger : JSON sur stdout, préfixe `<N>`, ligne `tool.call`. Pas de masquage, faute de Coffre.
- Une page UI témoin sous `/ui/`, en Tailwind, qui appelle une route de `contracts` et que le binaire embarque.
- Une unit systemd témoin avec `LoadCredentialEncrypted=`.
- La CI : unitaires, intégration avec un vrai client MCP, et régression du plafond RAM au repos sur le binaire (section 16.3).

**Vérifications**, chacune avec son repli :

| Vérification | Si elle échoue |
| --- | --- |
| Claude Code envoie un `progressToken` dans ses `tools/call` (5.5) | Le battement tombe ; la doc explique `CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT` |
| `bun-plugin-tailwind` s'applique au build `--compile` (11.6) | Décision rouverte |
| La route joker `/ui/*` et ses assets marchent dans le binaire (11.6) | Routage par hash (`useHashLocation`) |
| `docker run -i` s'arrête à l'EOF de stdin (8.8) | Sans effet : le Gateway arrête lui-même le conteneur par `docker kill` (9.5) |
| La liste `MDB_MCP_DISABLED_TOOLS` de `mongo-write` tient contre la 3.2.2 (6.10) | Corriger la liste |
| Les routes de `contracts` n'amènent pas `@hono/zod-openapi` dans le bundle du front (11.6) | Décision rouverte |
| L'import de `@umcp/ui/index.html` marche sous `linker = "isolated"`, en dev et dans le binaire (11.6) | Décision rouverte |
| `LoadCredentialEncrypted=` charge un credential `--user` scellé par TPM2 dans une unit `--user` (10.1) | Décision rouverte (ADR 0003) |

**Résultats des vérifications de la chaîne de build** (Bun 1.4.4) :

- `bun-plugin-tailwind` ne s'applique **pas** au `bun build --compile` de la ligne de commande : il ignore `[serve.static] plugins` de `bunfig.toml`, et la feuille embarquée garde ses `@theme` bruts. Il s'applique par l'API JS, `Bun.build({ compile, plugins })`, que `tools/build.ts` appelle et que `bun run build` utilise. **Décision rouverte**, à ratifier par le mainteneur avant que la V1 ne s'appuie dessus. Résolution proposée : build par l'API JS `Bun.build` (`tools/build.ts`), troisième exception Biome pour ce fichier (section 3.5), et `tailwindcss` aligné sur le Tailwind embarqué par le plugin (4.1.14, section 4.4) au lieu de la version épinglée au départ (4.3.5). Tant que ce n'est pas tranché, la branche applique cette proposition.
- La route joker `/ui/*` marche dans le binaire : `/ui`, `/ui/` et `/ui/servers/mongo` servent le même index. Les assets sont référencés en chemins absolus (`/chunk-<hash>.js`), donc un lien profond ne les casse pas. Le routage *history* reste.
- Les routes de `contracts` ne font pas entrer `@hono/zod-openapi` dans le front : elles sont des objets simples qui satisfont `RouteConfig` par un import de type. Le test e2e vérifie que le script servi ne contient ni `OpenAPIHono` ni `zod-openapi`.
- L'import de `@umcp/ui/index.html` marche sous `linker = "isolated"`, dans le binaire et en dev. En dev, il faut lancer `bun` depuis la racine du repo : le `bunfig.toml` est lu dans le dossier courant, et le plugin Tailwind ne s'applique pas autrement.

**Hors V0** : Coffre, vraie UI, Profils, supervision (crash, backoff), lazy-load et inactivité, Instantané, rechargement à chaud, interprétation de `npx`/`uvx`, Modules, `install`/`uninstall`, réémission du stderr.

**Recette**

- Une vraie Session Claude Code, branchée en `--scope local` sur un projet de test, appelle un tool à travers le Gateway.
- Deux Sessions ne lancent qu'un process du serveur.
- Chaque vérification a un résultat noté : elle passe, son repli s'applique, ou la décision est rouverte.
- La CI est verte.

La V0 ne remplace rien sur le poste.

### 15.2 V1 : le périmètre

**Contenu** : tout le reste de ce spec. Coffre et Jetons, UI, Profils, supervision, lazy-load et Instantané, rechargement à chaud, interprétation de `npx`/`uvx`, Module fs, `install`/`uninstall`, toute l'observabilité (masquage, réémission du stderr et sa limite, `settings.logLevel`, `--log-payloads` et son Problème, Problème « Secret trop court »), et `docs/branchement.md`.

**Seuil de bascule.** Les tickets de la V1 visent d'abord un état où le Gateway tourne en unit avec le Coffre, la supervision et l'interprétation de `npx`. À partir de là, le poste bascule serveur par serveur. Basculer un serveur, c'est retirer son entrée stdio de `~/.claude.json` ou des `.mcp.json`, saisir ses Secrets dans le Coffre et ajouter son entrée à la Config. Une copie des entrées retirées est gardée pour revenir en arrière.

1. **mongo**, en premier, le plus gros gain. Avec lui :
   - retirer l'entrée `mongodb-mcp-server@1.10.0` du scope user ;
   - désactiver le plugin mongodb, et copier ses skills dans `~/.claude/skills/` (licence Apache-2.0), en corrigeant la référence morte `mcp__mongodb__collection-schema` dans `mongodb-schema-design` et `mongodb-natural-language-querying`. Les mises à jour se suivent depuis `mongodb/agent-skills` ;
   - les 4 `mongo-*` (un par cluster) et leurs enveloppes `sh -c` qui chargent un fichier d'env disparaissent au profit de `mongo`.
2. **heroku**, avec la migration de `HEROKU_API_KEY`, aujourd'hui en clair dans `~/.claude.json`, vers le Coffre.
3. **coolify**, puis **grafana** (ses enveloppes `sh -c` qui chargeaient `~/.config/*-mcp/env` disparaissent), puis **fs**.
4. *Précision du spec* : **react-render-profile**, Serveur partageable, bascule aussi ; son entrée est à ajouter à la Config.

La recette mesure ensuite un poste entièrement basculé, après plusieurs jours d'usage réel.

**Recette** : les cinq critères (section 1.1), chacun avec sa preuve.

1. Une seule entrée HTTP, aucun Serveur partageable en stdio : `claude mcp list` sur le poste, et les `.mcp.json` des projets nettoyés.
2. Chaque Serveur agrégé tourne une fois : avec 5 Sessions, un seul process par serveur dans la cgroup de l'unit.
3. RAM stable : la mesure officielle de la section 16, qui vérifie les trois seuils.
4. Ajouter un serveur ne touche aucune config client : on ajoute une entrée par l'UI ; une Session ouverte la voit par `list_changed`, au mieux, et une nouvelle Session la voit à coup sûr.
5. Démarrage et redémarrage : l'unit démarre à l'ouverture de session, ou au boot avec `--at-boot`, et systemd relance le Gateway après un `kill -9` du MainPID.

S'y ajoutent l'e2e vert avec Claude Code et `docs/branchement.md` complète.

### 15.3 V1.1

**Contenu** : masque de tools côté Gateway ; champ `instructions` d'un Profil ; artefacts launchd et Docker (plist, Dockerfile, compose) ; doc du `.mcp.json` de projet et de la variable `${UMCP_PROFILE:-}`, sans code de plus.

Livrée, recette passée le 2026-12-22, sauf l'installation de la plist sur un vrai Mac, que personne n'a pu faire.

**Recette**

Passée sur un Gateway de dev (`umcp serve --port 7351`) servant le fixture `echo` de `packages/e2e`, et sur l'image du compose.

- Un tool masqué dans un Profil disparaît de son `tools/list`, et un appel à ce tool est refusé. Avec `hide: ["echo_hang"]`, `echo_hang` manque au `tools/list` de `/mcp/recette` mais reste dans celui de `/mcp/all`. Son `tools/call` répond `Unknown tool: echo_hang`, comme pour un nom inconnu (section 7.1).
- Un `instructions` écrit par `PUT /api/profiles/:name` remplace le texte assemblé. Avec un second serveur qui porte ses propres instructions, l'`initialize` du Profil renvoyait le bloc `## notes (tools préfixés notes_)`. Après le `PUT`, il renvoie le texte du Profil, et le texte assemblé revient quand un `PUT` retire `instructions` (section 7.4). Le changement suit le rechargement de la Config, environ 200 ms après le `PUT` (section 6.8). Un texte de 4 097 caractères est refusé en 422, un `If-Match` périmé en 412.
- La plist s'installe et le Gateway tourne sur un runner macOS, isolé par groupe de process, avec l'e2e vert. Le job `e2e-macos` de la CI (`macos-latest`) passe : le binaire, l'isolation par groupe de process et `/health` sans `/proc`. launchd ne se teste pas en CI, et l'installation de la plist par `umcp install` n'a pas été essayée sur un Mac.
- Après `compose up`, une Session Claude Code se connecte et appelle un tool. L'image ne lançait d'abord aucune entrée npm : il lui manquait `libatomic1`, dont le node géré a besoin, et `npm view` prenait l'avis de mise à jour de npm pour la version. Une fois les deux corrigés, en suivant `docs/docker.md` sur des volumes neufs, l'entrée `npx -y @modelcontextprotocol/server-everything` passe la Découverte (23 tools) et une Session (`claude -p`) appelle `everything_echo`. Les entrées uvx n'ont pas été essayées dans l'image.
- La doc du `.mcp.json` et de la variable d'env est écrite (`docs/branchement.md`, section 3). Elle a été suivie seule avec de vraies Sessions (`claude -p`). Le `.mcp.json` de projet prend le pas sur l'entrée user `umcp` et ne montre que les tools du Profil. `${UMCP_PROFILE:-}` donne le Profil nommé, tous les serveurs quand la variable est vide, et le 404 qui liste les Profils quand elle est fausse. L'approbation de l'entrée à la première Session, qui ne se montre qu'en mode interactif, n'a pas été essayée.

### 15.4 V1.2 : durcissement

**Contenu** : watchdog systemd ; filet `memory.max` de 1 Gio que le Gateway écrit sur sa propre feuille `gateway` (un `MemoryMax=` dans l'unit couvrirait aussi les Serveurs agrégés, et `MemoryHigh=` ralentirait une fuite sans l'arrêter) ; sandboxing de l'unit ; relais de l'elicitation `2026-07-28` et son test (section 5.6), puis réactivation de `delete` sur `mongo-write`, avec `confirmTools` (section 5.6).

Livrée, recette passée le 2026-12-22. Elle a trouvé le home entier en écriture sous le sandbox, corrigé avant la clôture.

**Recette**

Passée sur des units transitoires `systemd --user` lancées sous les directives de l'unit livrée (`test:e2e:watchdog`, `test:e2e:oom`, `test:e2e:sandbox`), et sur le Gateway installé du poste.

- Un Gateway figé par `SIGSTOP` est relancé par le watchdog. `test:e2e:watchdog` laisse battre le Gateway plusieurs périodes sans relance (`WatchdogSec=2s`), fige son MainPID, puis constate que systemd le relance et que le nouveau MainPID répond à `/health`.
- Un dépassement de `memory.max` sur la feuille `gateway` finit en OOM puis en relance, sans toucher aux Serveurs agrégés. `test:e2e:oom` baisse le plafond à 192 Mio par `UMCP_GATEWAY_MEMORY_MAX`, fait tourner le serveur `echo`, puis pousse le Gateway au-delà avec six corps de 100 Mio. Le journal de l'unit montre l'OOM du MainPID, aucun sous-cgroup `srv-*` ne compte d'`oom_kill`, et le Gateway relancé retrouve son plafond. Sur le Gateway installé, `gateway/memory.max` vaut 1073741824. Le vrai plafond de 1 Gio n'a pas été atteint.
- Le score de `systemd-analyze security umcp` est noté avant et après le sandboxing, et l'e2e reste vert sous sandbox. Mesuré hors ligne avec systemd 262 : 9.2 (UNSAFE) avant, 6.5 (MEDIUM) après le sandboxing, 6.4 avec `ProtectHome=read-only`. La section 14.2 donnait 6.3 pour la même unit, mesuré avec une version antérieure de systemd. `test:e2e:watchdog` et `test:e2e:oom` tournent sous ces directives et restent verts. Les cinq serveurs du poste (mongo, heroku, coolify, grafana, react-render-profile) démarrent sous le sandbox du Gateway installé et répondent à un appel en lecture. Ce Gateway tournait avec l'unit sandboxée et un drop-in qui ajoutait `ProtectHome=read-only`, en attendant `umcp install`.
- La recette a trouvé que `ProtectSystem=strict` laisse `/home`, `/root` et `/run/user` à `ProtectHome=`, que l'unit écartait. Un serveur pouvait donc écrire partout dans le home, `~/.npm` et `~/.docker/config.json` compris, et les `ReadWritePaths=` du home ne restreignaient rien. `ProtectHome=read-only` ferme cette porte, et `test:e2e:sandbox` vérifie qu'une écriture échoue dans le home et sous `/run/user` et passe dans un `ReadWritePaths=`. Le home en lecture seule a ensuite bloqué heroku-mcp-server, dont le REPL écrit `~/.heroku_repl_history` et `~/.heroku_repl_state` : chaque appel d'un tool `heroku_*` attendait le délai de 60 s. L'unit liste désormais ces deux fichiers.
- Un `delete` sur `mongo-write` demande une confirmation dans Claude Code, et un refus n'exécute rien. Une Session sans `elicitation` reçoit le refus du Gateway (`confirmation_required`). Vérifié avec Claude Code 2.1.348, un Gateway de dev et un Mongo jetable : `drop-collection` affiche la confirmation, un refus ne supprime rien, une acceptation supprime la collection, et une Session sans `elicitation` reçoit `confirmation_required`. Pas rejoué pendant la recette. `delete` est sorti de `MDB_MCP_DISABLED_TOOLS` dans l'entrée `mongo-write` de `examples/config.jsonc`. La Config du poste n'a pas d'entrée `mongo-write`.

### 15.5 V1.3 : export OTEL

Les logs du Gateway et les appels de tools se lisent dans Grafana, ou dans tout autre backend derrière un Collecteur. L'export est une fonction du Gateway, éteinte par défaut, et marche de la même façon avec le binaire et l'image docker.

Livrée, recette passée le 2026-12-23. Elle a trouvé le lien de Loki vers Tempo vide dans Grafana, corrigé avant la clôture.

**Contenu**

- **Activation** : `settings.otel.endpoint` dans la Config, rechargé à chaud. Sans cette clé, rien ne part. Il n'y a ni drapeau ni variable d'environnement : `umcp install` réécrit l'unit, et un drapeau ajouté à la main y serait perdu.
- **Transport** : OTLP/HTTP seulement, par le SDK OpenTelemetry, chargé par un `import()` dynamique quand la Config le demande. L'exportateur gRPC ne se charge pas dans un binaire compilé par Bun 1.5.0.
- **Logs** : l'export se branche derrière le logger maison, qui continue d'écrire sur stdout. Il reçoit les mêmes lignes, déjà masquées : tous les événements, le stderr des Serveurs agrégés, et les payloads quand `--log-payloads` est actif. Il suit `settings.logLevel`.
- **Traces** : un span par `tools/call`. Il prend pour parent le `traceparent` que la Session met dans `_meta`, s'il existe. Les lignes de log de l'appel portent le `traceId` et le `spanId`. Le Gateway transmet `traceparent` au Serveur agrégé, et les Modules l'ajoutent à leurs requêtes HTTP. Une ligne de stderr n'est rattachée qu'au serveur, sauf s'il écrit lui-même un `trace_id`.
- **Pas de métriques** : le backend les calcule depuis les logs ou les spans.
- **Identité** : `service.name=umcp`, `service.version` et `host.name`. Nos champs partent sous leurs propres noms.
- **Authentification** : `settings.otel.headers`, facultatif, vaut pour les logs et pour les traces. Une valeur peut citer un Secret du Coffre. Les variables `OTEL_EXPORTER_OTLP_*`, que les exportateurs du SDK lisent d'eux-mêmes, sont ignorées, `OTEL_EXPORTER_OTLP_LOGS_*` et `OTEL_EXPORTER_OTLP_TRACES_*` comprises : une clé posée là pour un autre programme partirait vers ce Collecteur.
- **Panne** : les lignes et les spans attendent dans deux files en mémoire de taille fixe, et les plus anciens sont perdus quand une file est pleine. Le Problème « Collecteur injoignable », un seul pour les deux files, dure jusqu'au retour, avec une ligne `warn` à la chute. Les appels de tools et stdout n'attendent jamais le Collecteur.

**Hors du projet** : le Collecteur, le backend, la rétention et les tableaux de bord. Le Gateway ne masque que les valeurs du Coffre. Tout autre nettoyage, et la traduction des champs vers les conventions d'OpenTelemetry, reviennent au Collecteur. Le repo en fournit un exemple de configuration.

**Recette**

Passée avec le binaire installé du poste et le Collecteur d'exemple (`docs/otel.md`), qui reçoit sur `127.0.0.1:4318` et relaie à un Grafana distant par un réseau privé, en gRPC. Les erreurs et les fuites ont été provoquées sur un second Gateway, isolé, servi par le même binaire avec le fixture `echo` de `packages/e2e`.

- Un appel depuis une vraie Session apparaît dans Loki et dans Tempo sous le même `trace_id`, avec les attributs de `docs/otel.md`. `mcp.session.id` manque sur ces appels, comme `docs/otel.md` l'annonce. Dans Grafana, le passage de Tempo à Loki est réglé, et une requête équivalente (service et `trace_id`), passée par l'API, trouve les lignes de l'appel. Le passage de Loki à Tempo ouvrait une requête vide : Grafana lisait `${__value.raw}`, dans le fichier de provisioning, comme une variable d'environnement. Écrit `$${__value.raw}` puis redéployé, le champ a sa valeur dans le Grafana en ligne, et le `trace_id` d'une ligne de Loki, demandé à Tempo par l'API, donne la trace de l'appel. Les liens n'ont pas été cliqués dans l'interface.
- Un `tool_error`, un `gateway_error` (`crashed`) et un `timeout` (`gateway_error` aussi) apparaissent dans les deux backends avec leur `outcome` et leur `errorCode`. Le `tool_error` n'a pas d'`errorCode`, car le tool n'en donne pas.
- Un appel à `fs_list_directory` donne une trace qui va du Gateway à l'API de fichiers : le span `GET /fs/:driveId/list-directory*path` a pour parent celui du Gateway. L'API lit donc `traceparent`.
- Aucune valeur du Coffre n'apparaît dans Loki ni dans Tempo. Un Secret témoin, écrit sur stderr en texte et en JSON, passé en argument et renvoyé par le tool, arrive dans Loki toujours sous la forme `«secret:temoin»`. Pour ce test, `--log-payloads` était actif et le Collecteur gardait les payloads et ne masquait rien. Les vraies valeurs n'ont pas été comparées une à une : une recherche des formes connues (clés Heroku, Grafana et Coolify, URI Mongo, `Bearer`) sur les lignes du poste n'a rien trouvé.
- Collecteur arrêté, les appels passent en 69 à 221 ms. `otel.unreachable` sort environ 3 s après l'arrêt, le Problème `collector_unreachable` apparaît dans `/api/state`, puis disparaît au retour, sans ligne ni span perdu.
- L'image docker envoie aussi ses logs et ses traces, avec la même clé `settings.otel` et l'adresse `http://host.docker.internal:4318`, comme le dit `docs/otel.md` pour Docker Desktop. Sa Config de test ne servait que `server-everything`. Le moteur Docker de Linux n'a pas été essayé.
- Export éteint, le MainPID du Gateway installé pèse 63,2 Mio de PSS au repos (`measure.py`, cinq relevés à 30 s, Config réelle, aucun serveur lancé), sous le plafond de 100 Mio (section 16.3). Cinq Sessions étaient ouvertes. `test:e2e:ram` passe aussi.

### 15.6 V1.4 : docker complet

Livrée, recette passée le 2026-11-29.

**Contenu livré** (section 8.8)

- Le Gateway parse `docker run` en options, image et arguments du conteneur. Une forme qu'il ne lit pas se lance telle qu'écrite.
- Il ajoute `-i` et `--rm` s'ils manquent, puis `--name umcp-<gateway>-<entrée>-<n>` et le label `umcp.gateway=<gateway>`. Un `--name` écrit est remplacé, avec le Problème `docker_name_replaced`.
- L'arrêt passe par `docker kill` sur le nom de l'instance (section 9.5). Au démarrage, le Gateway supprime les conteneurs qui portent son label, et seulement ceux-là.
- `memoryMax` devient `-m`. Un `-m` ou un `--memory-swap` écrit part, avec le Problème `docker_memory_replaced`.
- `/health` lit la RAM du conteneur dans sa cgroup et le signale par `memory_includes_page_cache: true`. L'UI l'affiche en « RAM conteneur ».
- La Version par défaut s'applique aux images : un tag est résolu en digest auprès du registre et noté dans `defaultVersions.docker`, et l'UI propose les mises à jour comme pour npm (section 8.2). Une image construite en local, sans digest de dépôt, se lance telle qu'écrite.

docker reste un prérequis du poste.

**Recette**

Passée sur un Gateway de dev (`bun run dev --port 7339`), avec docker 29.4.3.

- L'entrée grafana, sans `-m` dans ses `args` et avec `"memoryMax": "256M"`, tourne avec `HostConfig.Memory` à 268435456 (`docker inspect`).
- Après un `kill -9` du Gateway, aucun conteneur qu'il a lancé ne survit à son redémarrage. grafana s'arrête déjà de lui-même : le client `docker run -i` meurt avec le Gateway, le conteneur reçoit l'EOF et `--rm` le supprime. Le nettoyage a été vérifié à part, avec un conteneur `sleep` portant le label du Gateway, supprimé au redémarrage (`container.swept`), et un témoin `umcp-…` sans label, laissé en place.
- `/health` affiche la RAM du conteneur : `memory_mib: 38` pour grafana, avec `memory_includes_page_cache: true`.
- Le tag `mcp/time:latest`, absent de la Config, est résolu en digest et noté dans `defaultVersions.docker` (`config.default_version_written`), puis lancé à ce digest.

### 15.7 V1.5 : identité visuelle

L'apparence de l'UI suit `docs/design.md` (décision de la V1.5). Les parcours des écrans n'ont pas changé.

**Contenu**

- Les tokens des deux thèmes dans `packages/ui/styles.css` : le sombre de référence, le clair sous `prefers-color-scheme`, et le multiplicateur `--halo` qui vaut 0 en clair.
- Spline Sans et Spline Sans Mono, servies par le binaire avec leurs textes OFL. Toute valeur technique s'écrit en mono.
- La nouvelle icône et le logotype dans l'en-tête.
- Les composants de `packages/ui/src/components/ui/` aux rayons, bordures, témoins et états de `docs/design.md`, avec le même anneau de focus partout.
- La coquille (icône, logotype, onglets, Jeton en cours, déconnexion) sur tous les écrans connectés, ajout compris. L'onglet « Serveurs » reste actif sur le détail d'un serveur et sur l'ajout.
- Le toast de sonner pris sur les tokens.

**Recette**

- Chaque écran est capturé avant et après, en clair et en sombre.
- Le texte et les placeholders atteignent 4,5:1, les bordures de contrôles et les témoins 3:1, mesurés dans le navigateur sur le binaire et dans les deux thèmes.
- Au clavier, chaque contrôle focalisable montre l'anneau de 2 px en `--ring`, en clair comme en sombre.
- L'UI ne charge rien hors du Gateway : polices, icône, CSS et JS viennent du binaire, sous `default-src 'self'`.
- L'e2e est vert, plafond RAM au repos compris.

### 15.8 V1.6 : repo public

Le projet se partage dans le repo `payouri/umcp`, sous licence MIT, sans donnée du poste où il est né.

**Contenu**

- **Historique** : celui du repo privé d'origine, réécrit commit par commit. Les noms propres au poste, les liens vers les issues privées et les adresses personnelles en sont retirés, dans les fichiers comme dans les messages. Les dates d'auteur n'ont pas changé.
- **Exemples** : la Config d'exemple, les tests et les tâches du benchmark portent des noms inventés. Le Module fs montre comment lire une API HTTP (section 12), sans viser un serveur précis.
- **Doc** : le README présente le projet et son installation. Les ADR résument les recherches dont ils sont issus, et la spec se lit sans autre source.
- **Secrets** : `.gitleaks.toml` reprend les règles par défaut de gitleaks et écarte trois valeurs inventées par les tests. Le secret scanning et la push protection de GitHub sont actifs.
- **`main`** : elle ne reçoit que des PR, administrateur compris, et six des sept jobs de la CI doivent être verts. Le septième, `e2e-macos`, tourne sans bloquer : GitHub l'annule quand il n'a pas de machine macOS libre. Le push forcé et la suppression sont refusés.

**Hors du projet** : le repo d'origine reste privé. Ses issues ne sont pas transférées, celles qui servent encore sont réécrites ici.

**Recette**

Passée le 2026-12-23 sur un clone neuf de `payouri/umcp`, repris sans compte GitHub une fois le repo public.

- Les commits de `main` et ceux que GitHub crée pour les PR ne portent que des adresses noreply.
- gitleaks ne trouve rien sur tout l'historique. La recherche des noms propres au poste ne trouve rien dans les fichiers, leurs noms et les messages.
- La CI passe sur `main`, avec ses sept jobs. Huit commits anciens passent aussi le lint, le typecheck et une partie des tests unitaires : la réécriture n'a pas cassé le code qu'elle a touché.
- Le secret scanning de GitHub ne lève aucune alerte.

### 15.9 V1.7 : portabilité

**Contenu**

| Cible | Voie | Clé maître |
| --- | --- | --- |
| macOS Apple Silicon | binaire `umcp-darwin-arm64` et plist de la V1.1 | Keychain |
| Linux arm64 avec systemd 256 ou plus récent | binaire `umcp-linux-arm64`, unit comme en x64 | `systemd-creds` |
| Linux avec systemd 256 ou plus récent, sans TPM2 | binaire natif, sans code de plus | `systemd-creds`, scellé par la clé d'hôte (10.1) |
| Linux sans systemd, ou avec un systemd plus ancien | image `yourikane/umcp` (amd64 et arm64) et compose de la V1.1 | secret monté |

- Sous Linux, le binaire demande systemd 256, la première version qui a `systemd-creds --user`. Ubuntu 24.04 (255) et Debian 12 (252) passent donc par l'image, et `umcp install` y refuse de s'installer (14.4).
- Sur macOS, l'image tourne sous Docker Desktop, mais ce n'est pas une cible supportée : la RAM et l'isolation y sont celles de la VM. Sur un Linux sans systemd, `umcp serve` au premier plan marche aussi, avec le fichier de clé de `$XDG_DATA_HOME`, sans superviseur ni support.
- La publication se déclenche sur une release GitHub publiée, par deux workflows indépendants qui publient chacun de leur côté. Les deux refusent un tag qui n'est pas `vX.Y.Z`, puis lancent `bun run check` et l'e2e avant de publier :
  - les binaires demandent les trois cibles au vert, `ubuntu-latest`, `ubuntu-24.04-arm` et `macos-latest`. Les trois sont alors attachés à la release avec `SHA256SUMS`, chacun construit sur le runner de sa cible. Si une cible échoue, aucun binaire n'est attaché. C'est aussi le cas quand GitHub annule le job macOS faute de machine : la release reste sans binaires. Il faut alors relancer les jobs en échec de « Release binaries », depuis l'onglet Actions (« Re-run failed jobs ») ou par `gh run rerun <run-id> --failed`, dans les 30 jours. Les cibles déjà passées ne sont pas refaites, et les trois binaires sont attachés une fois macOS au vert ;
  - l'image demande amd64 et arm64 au vert (`ubuntu-latest` et `ubuntu-24.04-arm`). Un échec sur macOS ne la retient pas : la release peut porter l'image sans les binaires, ou l'inverse. Un tag déjà pris sur Docker Hub ne retient lui aussi que l'image.
- La version vient du tag de la release : `v1.7.0` donne `1.7.0` dans `/health`, le handshake MCP et OTEL, pour les binaires comme pour l'image. `tools/build.ts` la reçoit par `UMCP_BUILD_VERSION`, l'écrit dans le binaire et refuse tout ce qui n'est pas `X.Y.Z`. L'e2e teste ce même binaire. Sans cette variable, la version est `0.0.0-dev`. Le Gateway ne la lit jamais dans son environnement.
- L'image porte deux tags immuables, le SHA complet du commit et `vX.Y.Z`, sans `latest`. Le workflow refuse de pousser un tag qui existe déjà. Si la pose s'arrête entre les deux tags, relancer le job `publish` ajoute celui qui manque, à condition que l'autre désigne exactement le même manifeste ; sinon le job échoue sans rien pousser. Le repo Docker Hub a le réglage « immutable tags ». Le digest figure dans les notes de version.
- L'image contient le même exécutable que les binaires, avec ses licences dans `/usr/share/doc/umcp/` : `THIRD_PARTY_LICENSES.txt` et `LICENSE-bun.md`, celui du tag de Bun qui a construit le binaire.
- Il n'y a ni attestation de provenance, ni signature Developer ID, ni notarisation Apple, ni script d'installation. La doc télécharge par `curl`, qui ne pose pas l'attribut de quarantaine de macOS.
- La publication attend la V1.6 : un artefact d'un repo privé ne se télécharge pas sans authentification.

**Recette**

Sur macOS Apple Silicon, un Linux arm64 et un Linux sans TPM2, tous deux avec systemd 256 ou plus récent, et un Linux sans systemd ou avec un systemd plus ancien (par l'image) :

- Le Gateway s'installe depuis l'artefact publié, en suivant seulement la doc.
- Une Session Claude Code se connecte et appelle un tool d'un Serveur agrégé lancé par `npx`, et deux Sessions ne lancent qu'un process du serveur.
- Les Secrets restent lisibles après un redémarrage de la machine.
- Le Gateway est relancé après un `kill -9`.
- `/health` indique le mode d'isolation et, quand la cible le permet, la RAM.

## 16. Mesure de la RAM (livrable 7)

### 16.1 Méthode

- **Métrique** : le PSS lu dans `/proc/<pid>/smaps_rollup`, sommé par sous-arbre de process. Le PSS divise chaque page partagée entre les process qui la partagent, donc il s'additionne sans double compte (le RSS le surestime de 72 à 96 % ici). RSS et USS sont publiés comme bornes. L'unité est le **Mio**.
- **Avant** : le sous-arbre de chaque enfant direct d'un `claude` racine, wrappers `npm exec` et `sh -c` compris. Les shells de l'outil Bash et les enfants de moins de 60 s sont exclus.
- **Après** : le PSS des process de la cgroup de l'unit (MainPID dans `gateway`, Serveurs agrégés dans `srv-*`), plus les Serveurs par session restants, publiés à part. `memory.current` et `memory.peak` ne servent que de contrôle croisé (ils comptent le page cache et la mémoire noyau).
- **Protocole** : un dossier de mesure dédié, les autres Sessions fermées, des paliers N = 1 à 5. À chaque palier : attendre au moins 3 min, faire 5 relevés à 30 s d'écart, prendre la médiane, vérifier une dispersion d'au plus 5 %. Environ 25 min par série. L'ouverture des Sessions s'automatise dans tmux ; fermer les autres Sessions et autoriser le lancement reviennent à l'opérateur.
- **Script** : `tools/measure/measure.py`. Il se lance avec `python3 -I`, n'utilise que la stdlib et ne fait que lire ; il ne lit jamais `environ` et n'écrit jamais d'argv. `--json` archive chaque palier, `--summarize` produit le tableau final. Il appelle `POST /api/prewarm` et `POST /api/stop-all` avec `curl`.
- **Pendant la mesure**, l'unit n'a ni capabilities ni `MemoryHigh=`/`MemoryMax=` bas.

### 16.2 Baseline (« avant »)

Mesurée sur une machine de dev Linux, 9 sous-arbres MCP stdio par Session :

| Sessions | Process | PSS total (Mio) | dont wrappers `npm exec` |
| --: | --: | --: | --: |
| 1 | 18 | 1 392,6 | 48,7 % |
| 2 | 36 | 2 739,8 | 48,5 % |
| 3 | 54 | 4 083,9 | 48,4 % |
| 4 | 72 | 5 412,0 | 48,6 % |
| 5 | 90 | 6 767,7 | 48,5 % |

Linéaire : +1 344 Mio par Session. Les Serveurs partageables en font 67 %. C'est une mesure « fraîche » : des Sessions ouvertes depuis 1 à 3 h pèsent 6 à 11 % de moins, d'où la même discipline de stabilisation pour l'« après ». Les gains rapides faits hors projet ne changent pas cette référence. Ordre de grandeur attendu après le Gateway : ≈ 2 Gio à N = 5, soit ≈ −70 %.

### 16.3 Seuils (« après »)

| Seuil | Grandeur | Quand |
| --- | --- | --- |
| **Plafond au repos : 100 Mio** | PSS du MainPID, état *Gateway au repos*, Config réelle chargée | au palier `apres-N0` (démarrage) et au retour au repos après la série (Sessions fermées, `stop-all`, même stabilisation) |
| **Coût marginal : 10 Mio** | (PSS(N=5) − PSS(N=1)) / 4 de la cgroup de l'unit, Serveurs agrégés préchauffés | pendant la série |
| **Dérive : 10 Mio** | MainPID(N=5, +1 h) − MainPID(N=5, frais) | après 1 h sans activité à N = 5 |

- Le plafond est un **critère mesuré, pas une limite noyau** : sous charge, le Gateway le dépasse légitimement.
- Après 1 h, le PSS de la cgroup entière est publié sans bloquer : la dérive des serveurs (jusqu'à +16 % en 1 à 3 h) n'est pas imputable au Gateway.
- **Mesure officielle** : `measure.py` sur le poste, avec la Config réelle, à la recette de la V1.
- **Test de régression en CI**, sur le binaire compilé et la Config d'exemple : PSS au démarrage ; connexion de 5 clients MCP et coût marginal du MainPID ; quelques appels, puis déconnexion et `stop-all` ; PSS au retour au repos. Il échoue si l'un des deux relevés au repos dépasse 100 Mio. Stabilisation raccourcie (~30 s). En CI, rien ne partage les pages du binaire : le PSS y vaut à peu près le RSS, ce qui rend le test plus sévère. La vérification d'1 h n'est pas en CI.

## 17. Questions ouvertes pour le mainteneur (livrable 8)

Aucune ne bloque la V0 ni la V1.

1. **coolify 4.3.1 sur npm** : demander à wrediam de la publier, ou publier un fork scopé. L'entrée coolify redeviendrait `npx -y coolify-mcp-server@4.3.1`, sans clone local.
2. **grafana par le binaire `mcp-grafana`** plutôt que docker : il est publié à chaque release et passerait sous la supervision complète (sous-cgroup, `memoryMax`, RAM dans `/health`). La Config d'exemple garde docker, épinglé par digest avec `"memoryMax": "256M"`.
3. **Signaler en amont à `heroku/heroku-mcp-server`** le seuil de version faux (« ≥ 10.10 » alors que `repl` manque en 10.17) et le garde-fou qui ignore stderr.

Les *Précisions du spec* (sections 5.2, 6.5, 6.8, 6.10, 11.1, 11.2, 14.4 et 15.2) sont à relire au même moment : elles tirent la conséquence de décisions de la carte, sans ticket propre.

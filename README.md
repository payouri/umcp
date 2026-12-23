# universal-mcp

Gateway MCP local. Un seul process, `umcp`, lance les serveurs MCP partageables et les expose en HTTP sur `127.0.0.1:7337` à toutes les Sessions Claude Code.

Sans lui, chaque Session Claude Code relance ses propres copies de ces serveurs, et la RAM de chaque copie s'ajoute à celle des autres. Avec lui, chaque serveur tourne une seule fois, et une Session de plus ne lance aucun process MCP.

Le vocabulaire (Gateway, Session, Serveur agrégé, Profil, Jeton, Coffre, Config) est défini dans [CONTEXT.md](CONTEXT.md). L'architecture est dans [docs/spec.md](docs/spec.md).

## Prérequis

- Linux x86-64 ou arm64 avec systemd 256 ou plus récent (`systemd --user` et `systemd-creds --user`) ;
- ou macOS sur Apple Silicon (LaunchAgent launchd et Keychain) ;
- ou Docker, pour les autres Linux.

Bun ne sert qu'à développer ou à compiler depuis les sources (voir « Lancer en dev »).

## Installer et brancher Claude Code

Chaque [release GitHub](https://github.com/payouri/umcp/releases) porte un binaire pour Linux x64, Linux arm64 et macOS sur Apple Silicon. [docs/branchement.md](docs/branchement.md) donne les commandes pour le télécharger, le vérifier et lancer son `install`. L'image `yourikane/umcp` et son compose sont décrits dans [docs/docker.md](docs/docker.md).

`install` copie le binaire dans `~/.local/bin/umcp`, écrit l'unit `systemd --user` (le LaunchAgent sur macOS), crée le Jeton `claude-code` et ajoute l'entrée `umcp` à Claude Code. Les étapes, les drapeaux, le choix d'un Profil par projet et la désinstallation sont dans [docs/branchement.md](docs/branchement.md).

## Lancer en dev

Il faut Bun 1.5.0, la version de `packageManager`. Le preload `tools/check-bun-version.ts` refuse toute autre version, y compris celle d'un paquet de distribution en retard. Installez-le par le script officiel dans `~/.bun/bin`, puis liez-le dans `/usr/local/bin` pour que tous les shells le trouvent (ou mettez `~/.bun/bin` en tête du `PATH`) :

```sh
curl -fsSL https://bun.com/install | bash
sudo ln -sf "$HOME/.bun/bin/bun" /usr/local/bin/bun
sudo ln -sf "$HOME/.bun/bin/bun" /usr/local/bin/bunx
bun --version   # 1.5.0
bun install
```

```sh
bun run dev
```

`tools/dev.ts` compile `.dev/umcp` (sans toucher à `dist/umcp`, celui que copie `dist/umcp install`) et le lance sur le port 7338, avec ses dossiers XDG dans `.dev/` (ignoré par git). Le port 7337 reste donc libre pour un Gateway installé. `--port <n>` en choisit un autre.

Au premier lancement, il pose une Config vide et un Jeton de dev, rangé dans `.dev/token`. Le terminal affiche l'adresse de l'UI et le Jeton à coller dans l'UI au premier chargement. Ensuite, chaque modification d'une source de `packages/*/src` (hors tests), de `packages/ui/index.html` ou de `packages/ui/styles.css` reconstruit le binaire et le relance. Si le build échoue, le Gateway reste arrêté jusqu'à la modification suivante. Pour repartir de zéro, supprimez `.dev/`.

```sh
curl -s -H "Authorization: Bearer $(cat .dev/token)" http://127.0.0.1:7338/health
```

Toutes les routes, `/health` compris, demandent un Jeton en `Authorization: Bearer`. L'UI le garde dans le `localStorage` du navigateur. La Config de dev est `.dev/universal-mcp/config.jsonc`, rechargée à chaud. [examples/config.jsonc](examples/config.jsonc) montre une Config complète.

En dev, les Serveurs agrégés tournent dans un groupe de process et pas dans une sous-cgroup : `/health` affiche `"isolation": "process-group"`. C'est le repli prévu hors systemd (spec, section 9.1).

### Essayer des variantes avec le mode live d'impeccable

Testé avec impeccable 0.1.27. Avec `bun run dev` lancé, demandez `/impeccable live` à Claude Code depuis `packages/ui`, puis rechargez la page : on choisit un élément, on compare les variantes et on en accepte une, que l'agent écrit dans le `.tsx`.

`live` modifie `packages/ui/index.html` (sa CSP et un script). Le build de dev ouvre alors un peu plus la CSP (`style-src 'self' 'unsafe-inline'`, images `data:`) et recharge la page à chaque nouveau bundle, ce qui ferme un dialogue ouvert.

Pour l'arrêter, depuis `packages/ui`, avec le lanceur `scripts/impeccable` du dossier du skill :

```sh
impeccable live-server stop
```

Cette commande remet `index.html` à l'identique. Tant que `live` y est injecté, `bun run build` échoue, et il ne faut pas commiter le fichier.

## Lancer depuis les sources, sans build

Pour lancer `main.ts` directement, sans recompiler ni relancer à chaque modification. Lancez `bun` depuis la racine du repo : le `bunfig.toml` n'est lu que dans le dossier courant, et sans lui le plugin Tailwind ne s'applique pas à l'UI.

### 1. Isoler les dossiers du Gateway

Le Gateway range sa Config, son état et son Coffre sous les dossiers XDG (`~/.config/universal-mcp`, `~/.local/state/universal-mcp`, `~/.local/share/universal-mcp`). Si le service est déjà installé sur le poste, un Gateway de dev qui partage ces dossiers ne peut pas ouvrir le Coffre : le service lit sa clé maître par `systemd-creds`, alors qu'en dev la clé est un fichier `master.key`. Donnez au dev ses propres dossiers :

```sh
export UMCP_DEV="$HOME/.cache/umcp-dev"
export XDG_CONFIG_HOME="$UMCP_DEV/config"
export XDG_STATE_HOME="$UMCP_DEV/state"
export XDG_DATA_HOME="$UMCP_DEV/data"
```

Ces variables doivent être posées dans chaque shell qui lance le Gateway ou crée un Jeton.

### 2. Créer un Jeton

Hors de `umcp install`, de `bun run dev` et de `umcp token <nom>`, aucune commande ne crée de Jeton. `umcp token <nom>` crée un Jeton hors ligne dans le Coffre, avec la clé que lit le Gateway, et l'affiche une fois : `bun packages/cli/src/main.ts token dev` suffit. Sinon, créez-le avec le code du Gateway, depuis `packages/cli` (avec le linker isolé, c'est ce paquet qui résout `@umcp/gateway` et `@umcp/platform`) :

```sh
cd packages/cli && bun -e "
import { ensureToken, vaultPath } from '@umcp/gateway';
import { createBunPlatform } from '@umcp/platform';
const t = await ensureToken({
  vaultPath: vaultPath(process.env),
  key: await createBunPlatform().masterKey(),
  name: 'dev',
});
console.log(t?.value ?? 'le Jeton dev existe déjà');
" && cd -
```

La valeur ne s'affiche qu'une fois. Gardez-la dans `UMCP_TOKEN`. La clé `master.key` est créée au premier passage, dans `$XDG_DATA_HOME/universal-mcp`.

### 3. Lancer le Gateway

```sh
bun packages/cli/src/main.ts serve --log-format pretty
```

Les drapeaux :

- `--port <n>` : le port d'écoute, 7337 par défaut. Prenez-en un autre si le service installé tourne déjà (`--port 7447`).
- `--log-format pretty` : des logs lisibles dans le terminal. Le défaut, `json`, est fait pour journald.
- `--log-payloads` : écrit en `debug` les arguments et les résultats de chaque appel de tool, avec les Secrets masqués.

Au premier démarrage, le Gateway écrit une Config vide dans `$XDG_CONFIG_HOME/universal-mcp/config.jsonc`, avec son schéma JSON à côté. L'UI est sur <http://127.0.0.1:7337/ui/>, et pour vérifier :

```sh
curl -s -H "Authorization: Bearer $UMCP_TOKEN" http://127.0.0.1:7337/health
```

### Lancer un Module seul

Un Module du Serveur maison se lance en stdio, sans le Gateway, avec les variables `<API>_*` qu'il attend :

```sh
FS_BASE_URL=https://fs.example.net FS_API_KEY=... bun packages/cli/src/main.ts modules fs
```

Sans ses variables, il sort en listant celles qui manquent.

## Le binaire compilé

```sh
bun run build
```

`tools/build.ts` produit `dist/umcp`, un exécutable autonome qui embarque l'UI. Il compile `bun-linux-x64` et `bun-darwin-arm64` : le binaire de la machine qui construit sort dans `dist/umcp`, l'autre dans `dist/umcp-<cible>`. `bun run build --target bun-linux-arm64` ne construit que cette cible. Le build ne vérifie pas les types : passez par `bun run typecheck` avant.

### Le lancer à la main

`dist/umcp` accepte les mêmes commandes que les sources :

```sh
dist/umcp serve --port 7447
dist/umcp modules fs
dist/umcp --help
```

Hors du service, il se comporte comme lancé depuis les sources : il lit les dossiers XDG, prend sa clé maître dans `master.key` et attend un Jeton créé comme à l'étape 2. Gardez des variables `XDG_*` à part pour ne pas toucher aux dossiers du service.

### L'installer comme service

```sh
dist/umcp install
```

Sur macOS, `install` écrit un LaunchAgent à la place de l'unit `systemd --user` (voir [docs/branchement.md](docs/branchement.md), section 7). Sur Linux, `install` copie le binaire dans `~/.local/bin/umcp`, écrit l'unit `systemd --user`, scelle la clé maître, crée le Jeton `claude-code`, puis ajoute l'entrée `umcp` à Claude Code. Il refuse de tourner depuis les sources. Relancer `install` après un nouveau build sert de mise à jour.

[docs/branchement.md](docs/branchement.md) détaille l'installation, ses drapeaux, le choix d'un Profil par projet, l'exploitation du service (`systemctl --user`, `journalctl`) et la désinstallation.

## Envoyer les logs et les traces à un Collecteur OpenTelemetry

Le Gateway écrit son journal sur stdout. Il peut aussi l'envoyer en OTLP/HTTP à un Collecteur : ajoutez `settings.otel` à la Config (`~/.config/universal-mcp/config.jsonc`).

```jsonc
"settings": { "otel": { "endpoint": "http://127.0.0.1:4318" } }
```

`endpoint` est l'adresse de base du Collecteur, et le Gateway poste sur `/v1/logs` et `/v1/traces`. Le réglage s'applique sans redémarrage, et rien ne part sans lui. Toutes les lignes partent, stderr des serveurs compris, au niveau de `settings.logLevel`, et chaque appel de tool donne un span, dont le `traceId` figure sur les lignes de l'appel. La trace continue chez le serveur, qui reçoit un `traceparent`, et les Modules le reprennent dans leurs requêtes HTTP : une API qui trace ses requêtes apparaît dans la même trace. Les valeurs du Coffre sont masquées dans les lignes et dans les spans. Le reste n'est pas nettoyé : à filtrer dans le Collecteur, dont [docs/otel.md](docs/otel.md) donne un exemple prêt à lancer. Avec un Collecteur lent ou arrêté, le Gateway garde en mémoire les 2 048 dernières lignes et les 2 048 derniers spans, et perd les plus anciens. Tant qu'il ne prend pas les envois, l'UI affiche le Problème « Collecteur injoignable », avec la cause. Pour le conteneur, voir [docs/docker.md](docs/docker.md).

Un Collecteur protégé ou un service hébergé demande en général une clé. `settings.otel.headers` ajoute des en-têtes HTTP aux envois, et la clé reste dans le Coffre :

```jsonc
"settings": {
  "otel": {
    "endpoint": "https://otlp.example.com",
    "headers": { "Authorization": "${secret:otel/authorization}" }
  }
}
```

Une valeur est soit en clair, soit une référence entière à un Secret. Le Secret `otel/authorization` contient donc tout l'en-tête, `Bearer` compris. Tant qu'il manque, rien ne part et un Problème le nomme.

## Tests et vérifications

```sh
bun run check              # lint, typecheck, tests unitaires
bun run test:integration
bun run test:e2e           # reconstruit dist/umcp avant de tourner
```

[AGENTS.md](AGENTS.md) liste les commandes du plus étroit au plus large, les pièges de l'outillage et la couche de test à lancer selon le paquet touché. Les règles de code sont dans [CODING_STANDARDS.md](CODING_STANDARDS.md).

## Organisation du repo

| Paquet               | Rôle                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------- |
| `packages/cli`       | Le binaire `umcp` : les sous-commandes et la composition du tout                            |
| `packages/gateway`   | Le Gateway : Config, Coffre, Jetons, relais MCP, API d'admin                                |
| `packages/platform`  | Tous les appels à Bun (serve, spawn, fichiers, systemd-creds), et leurs faux pour les tests |
| `packages/contracts` | Les schémas et les routes qui traversent le fichier ou le réseau                            |
| `packages/modules`   | Le Serveur maison, un Module par API interne                                                |
| `packages/ui`        | L'UI d'admin, en React                                                                      |
| `packages/e2e`       | Les tests du binaire compilé                                                                |

Les décisions d'architecture sont dans [docs/adr/](docs/adr/).

## Licence

MIT, voir [LICENSE](LICENSE). Les dépendances directes sont sous MIT, Apache-2.0, BSD-3-Clause, ISC ou Unlicense, toutes compatibles avec cette licence.

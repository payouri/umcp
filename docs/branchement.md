# Brancher Claude Code au Gateway

Cette page suffit pour installer le Gateway sur le poste, brancher Claude Code, choisir un Profil par projet et exploiter le service. Le vocabulaire (Gateway, Session, Serveur agrégé, Profil, Jeton, Agent, Coffre, Config) est défini dans [CONTEXT.md](../CONTEXT.md). Les décisions de fond sont dans [docs/spec.md](spec.md), section 14.

Le Gateway écoute sur `127.0.0.1:7337`. Il n'est joignable que depuis le poste.

## 1. Installer

Chaque [release GitHub](https://github.com/payouri/umcp/releases) porte un binaire par cible : Linux x64, Linux arm64 et macOS sur Apple Silicon. Téléchargez celui de la machine, vérifiez sa somme, puis lancez son `install`. Pour le construire soi-même, voir « Compiler depuis le repo » plus bas.

Les binaires Linux demandent systemd 256 ou plus récent (`systemctl --version`) : `install` scelle la clé maître avec `systemd-creds --user`, apparu dans cette version. Un TPM2 n'est pas nécessaire : sans lui, la machine s'installe comme les autres, et `systemd-creds` scelle la clé maître avec la clé d'hôte ([spec, section 10.1](spec.md#101-coffre)). Un Linux sans systemd, ou avec un systemd plus ancien (Ubuntu 24.04 livre le 255, Debian 12 et Raspberry Pi OS bookworm le 252), passe par l'image Docker ([docker.md](docker.md)).

### Linux x64

```sh
curl -fLO https://github.com/payouri/umcp/releases/latest/download/umcp-linux-x64 &&
curl -fLO https://github.com/payouri/umcp/releases/latest/download/SHA256SUMS &&
sha256sum -c --ignore-missing SHA256SUMS &&
mv umcp-linux-x64 umcp &&
chmod +x umcp &&
./umcp install
```

### Linux arm64

```sh
curl -fLO https://github.com/payouri/umcp/releases/latest/download/umcp-linux-arm64 &&
curl -fLO https://github.com/payouri/umcp/releases/latest/download/SHA256SUMS &&
sha256sum -c --ignore-missing SHA256SUMS &&
mv umcp-linux-arm64 umcp &&
chmod +x umcp &&
./umcp install
```

### macOS sur Apple Silicon

```sh
curl -fLO https://github.com/payouri/umcp/releases/latest/download/umcp-darwin-arm64 &&
curl -fLO https://github.com/payouri/umcp/releases/latest/download/SHA256SUMS &&
shasum -a 256 -c --ignore-missing SHA256SUMS &&
mv umcp-darwin-arm64 umcp &&
chmod +x umcp &&
./umcp install
```

Le binaire macOS n'est ni signé Developer ID ni notarisé. Un téléchargement par `curl` ne pose pas l'attribut de quarantaine. Après un téléchargement par navigateur, macOS refuse de le lancer : retirez l'attribut avec `xattr -d com.apple.quarantine umcp`.

La vérification doit afficher `OK` (ou `Réussi`) pour le binaire téléchargé. `--ignore-missing` écarte les deux autres binaires listés dans `SHA256SUMS`. Les commandes de chaque bloc sont chaînées par `&&` : si un téléchargement ou la vérification échoue, les suivantes ne s'exécutent pas, et il ne faut pas les lancer à la main. Pour une version précise, remplacez `latest/download` par `download/vX.Y.Z`. Une release n'a ses fichiers qu'une fois les tests passés sur les trois cibles : avant cela, ou s'ils échouent, `curl` répond 404. Quand GitHub n'a pas trouvé de machine macOS, elle reste sans fichiers jusqu'à ce que le mainteneur relance le workflow ([spec, section 15.9](spec.md#159-v17--portabilité)).

Les licences des dépendances embarquées sont attachées à la même release : `THIRD_PARTY_LICENSES.txt` pour les paquets et les polices, `LICENSE-bun.md` pour le runtime Bun que le binaire contient.

### Compiler depuis le repo

Depuis la racine du repo, compiler le binaire puis l'installer :

```sh
export PATH="$HOME/.bun/bin:$PATH"
bun run build
dist/umcp install
```

### Ce que fait `install`

`install` ne fonctionne qu'avec le binaire compilé. Lancé depuis les sources, il s'arrête en affichant un message.

Sous Linux, il vérifie d'abord que systemd est en version 256 ou plus récente. Sinon, ou si `systemctl --version` ne donne pas de version, il s'arrête sans rien écrire et renvoie à l'image Docker.

Ce que fait `install`, dans l'ordre :

1. copie le binaire dans `~/.local/bin/umcp`, par renommage atomique ;
2. écrit l'unit `~/.config/systemd/user/umcp.service` ;
3. génère la clé maître si elle manque, et la scelle dans `~/.config/credstore.encrypted/universal-mcp-key` avec `systemd-creds` ; ne jamais la supprimer, le Coffre deviendrait illisible ;
4. crée le Jeton `claude-code` s'il manque, l'affiche une seule fois et le range selon `--token-to` ;
5. écrit une Config vide si elle manque ;
6. ajoute l'entrée `umcp` à Claude Code (voir 2), sauf avec `--no-claude` ;
7. recharge systemd, puis démarre le service, ou le redémarre s'il tourne déjà.

Les drapeaux :

- `--at-boot` : lance `loginctl enable-linger` pour que le Gateway démarre au boot, sans session ouverte (voir 7).
- `--token-to settings|environment.d|stdout` : où ranger le Jeton `claude-code`. Défaut : `settings` (voir 2).
- `--no-claude` : n'ajoute pas l'entrée à Claude Code. Utile si `claude` n'est pas dans le `PATH`, ou si l'entrée est gérée à la main.

Relancer `install` sert de mise à jour : le binaire est remplacé, l'unit réécrite, le service redémarré. Les Jetons, la Config et le Coffre ne bougent pas.

### Ajouter un premier serveur

Après une première installation, la Config est vide et le Gateway n'expose aucun tool.

1. Ouvrez l'UI sur <http://127.0.0.1:7337/ui/>.
2. Collez la valeur du Jeton `claude-code`. `install` l'affiche à sa création et la range par défaut dans la clé `env.UMCP_TOKEN` de `~/.claude/settings.json` (les autres rangements sont au 2).
3. Choisissez « Ajouter un serveur », collez un bloc `mcpServers`, puis importez-le. Par exemple, avec un serveur d'essai lancé par `npx` :

```json
{
  "mcpServers": {
    "everything": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-everything"]
    }
  }
}
```

Ouvrez ensuite une Session Claude Code et demandez-lui d'appeler le tool `everything_echo`.

## 2. L'entrée user et le Jeton

L'entrée que `install` ajoute à Claude Code ressemble à ceci :

```sh
claude mcp add --transport http --scope user umcp http://127.0.0.1:7337/mcp \
  --header 'Authorization: Bearer ${UMCP_TOKEN}'
```

Les guillemets simples comptent : ils empêchent le shell de développer `${UMCP_TOKEN}`. C'est Claude Code qui le fait, au lancement, à partir de son environnement. Le Jeton n'est donc jamais écrit en clair dans `~/.claude.json`.

Le Gateway exige la révision `2026-07-28` du protocole MCP, donc Claude Code 2.1.274 ou plus récent. Un client plus ancien reçoit une erreur dès son `initialize` ([ADR 0005](adr/0005-les-sessions-parlent-2026-07-28.md)). Pour Codex, il faut activer sa feature `mcp_2026_07_28`.

`UMCP_TOKEN` peut venir de trois endroits, selon `--token-to` :

- **`settings`** (défaut) : la clé `env.UMCP_TOKEN` de `~/.claude/settings.json`. Les autres clés du fichier restent en place. Ça vaut pour tout lancement de Claude Code (VS Code, terminal, SSH), sans reconnexion.
- **`environment.d`** : le fichier `~/.config/environment.d/50-universal-mcp.conf`, en `0600`. Toute la session graphique en hérite, Codex compris, mais il faut se déconnecter et se reconnecter pour qu'il soit lu.
- **`stdout`** : `install` affiche le Jeton une fois et n'écrit rien. À vous de le mettre dans l'environnement de Claude Code, par exemple dans votre profil de shell. Une variable exportée dans un terminal n'atteint que les Sessions lancées depuis ce terminal.

Pour vérifier que la variable est bien là dans le contexte qui lance Claude Code, un `echo $UMCP_TOKEN` dans ce contexte doit afficher la valeur. Si l'entrée répond 401, c'est presque toujours la variable qui manque.

## 3. Choisir le Profil par projet

Par défaut, `umcp` expose tous les Serveurs agrégés (`/mcp`). Pour qu'un projet ne voie qu'un Profil, ajoutez dans ce projet une entrée `local` du **même nom `umcp`**. Elle gagne sur l'entrée user :

```sh
claude mcp add --scope local --transport http umcp \
  http://127.0.0.1:7337/mcp/<profil> \
  --header 'Authorization: Bearer ${UMCP_TOKEN}'
```

Remplacez `<profil>` par le nom d'un Profil défini dans l'UI. Quelques points à connaître :

- rien n'est commité, et Claude Code ne demande aucune approbation ;
- l'entrée suit les sous-dossiers et les worktrees du projet ;
- Claude Code affiche en permanence l'avertissement « Conflicting scopes » : c'est attendu ;
- le header se répète à chaque projet ;
- un Profil inconnu donne une erreur 404 qui liste les Profils existants. Claude Code ne rejoue pas la requête, il faut corriger l'URL.

### Par un `.mcp.json` de projet

Le même choix peut être commité avec le code. Un `.mcp.json` à la racine du projet :

```json
{
  "mcpServers": {
    "umcp": {
      "type": "http",
      "url": "http://127.0.0.1:7337/mcp/<profil>",
      "headers": {
        "Authorization": "Bearer ${UMCP_TOKEN}"
      }
    }
  }
}
```

Ce que ce fichier impose à l'équipe :

- le Profil est le même pour tous ceux qui clonent le projet. Chacun doit avoir le Profil `<profil>` dans sa Config, sinon il reçoit le 404 de la section 3 ;
- Claude Code demande d'approuver l'entrée à la première session dans le projet. Chaque membre répond pour son poste, et le choix reste attaché à ce projet ;
- chacun doit définir `UMCP_TOKEN` (voir 2). Le fichier ne contient que la référence au Jeton, jamais sa valeur.

Combinaison avec l'entrée user : l'entrée du projet porte le même nom `umcp`, donc elle prend le pas sur l'entrée user dans ce projet. L'entrée user reste en place pour les autres projets. Si un membre refuse l'approbation, l'entrée du projet est désactivée ; vérifiez sur le poste ce que Claude Code expose alors, avant de compter sur l'entrée user comme repli.

### Par une variable dans l'URL de l'entrée user

Au lieu d'écrire un Profil dans l'entrée user, on le lit dans une variable `UMCP_PROFILE`. Retirez d'abord l'entrée que `install` a écrite, puis ajoutez la nouvelle :

```sh
claude mcp remove umcp --scope user
claude mcp add --transport http --scope user umcp \
  'http://127.0.0.1:7337/mcp/${UMCP_PROFILE:-}' \
  --header 'Authorization: Bearer ${UMCP_TOKEN}'
```

Les guillemets simples empêchent le shell de développer `${UMCP_PROFILE:-}`. C'est Claude Code qui le fait au lancement, comme pour `UMCP_TOKEN`.

Sans valeur, l'URL finit par `/mcp/`. Le Gateway route `/mcp/` vers le même gestionnaire que `/mcp` (`packages/gateway/src/http/app.ts`) : sans Profil dans le chemin, il sert le Profil par défaut s'il est défini et activé, sinon tous les Serveurs agrégés. Une variable vide ne casse donc rien, et `/mcp/` vaut `/mcp`. Une valeur fausse, en revanche, donne le 404 de la section 3.

Dépendance à l'environnement : Claude Code lit la variable à son lancement, dans son environnement. Une variable exportée dans un terminal n'atteint que les Sessions lancées depuis ce terminal. Lancé depuis VS Code, Claude Code hérite de l'environnement de la session graphique, pas de votre shell. Pour que la valeur atteigne tous les lancements, mettez-la dans la clé `env` de `~/.claude/settings.json`, comme `UMCP_TOKEN` avec `--token-to settings` :

```json
{
  "env": {
    "UMCP_PROFILE": "<profil>"
  }
}
```

Coût : la variable vaut pour tous les projets du poste. Il n'y a donc qu'un Profil par poste, et changer de Profil pour un projet n'est pas possible sans changer la valeur pour tous les autres.

### Comparer les trois mécanismes

| Mécanisme | Ce qui est commité | Approbation | Coût par projet |
|---|---|---|---|
| Entrée `local` (section 3) | rien | aucune | une commande `claude mcp add` par projet, le header à répéter, l'avertissement « Conflicting scopes » en permanence |
| `.mcp.json` de projet | le fichier, avec le Profil et la référence à `UMCP_TOKEN` | une fois par projet et par membre, à la première session | rien après le commit, mais chaque membre doit avoir `UMCP_TOKEN` et approuver |
| Variable `UMCP_PROFILE` dans l'entrée user | rien | aucune | aucun, mais un seul Profil par poste, pour tous les projets |

## 4. Brancher un autre Agent

Un Agent (Codex, un script CI, un autre poste) a son propre Jeton, pour que ses appels soient identifiés dans les logs et dans l'UI, et pour pouvoir le révoquer seul.

1. Dans l'UI, créez un Jeton avec un nom en minuscules, chiffres et tirets, 32 caractères au plus (par exemple `codex`). Sa valeur ne s'affiche qu'une fois : copiez-la tout de suite.
2. Dans l'environnement de l'Agent, mettez cette valeur dans `UMCP_TOKEN`, sous le même nom de variable.
3. Ajoutez l'entrée de l'Agent, avec le même `http://127.0.0.1:7337/mcp` ou `/mcp/<profil>`, et le même header `Authorization: Bearer ${UMCP_TOKEN}`.

Tous les Jetons donnent les mêmes droits. Le Jeton sert seulement à savoir qui fait l'appel. Pour retirer un Agent, révoquez son Jeton dans l'UI. Les autres Agents ne sont pas touchés.

Un Agent qui a un shell peut aussi piloter une entrée comme une commande, sans charger les schémas de ses tools : voir [docs/cli.md](cli.md).

## 5. Retirer les entrées stdio que le Gateway reprend

Une entrée stdio et l'entrée `umcp` exposent les mêmes tools deux fois, et le Gateway lancerait alors un second process. Pour chaque Serveur agrégé déjà présent dans Claude Code :

1. vérifiez-le avec `claude mcp list`, et regardez aussi les `.mcp.json` des projets ;
2. gardez une copie de l'entrée, pour revenir en arrière en cas de besoin ;
3. supprimez-la :

```sh
claude mcp remove <nom> --scope user
```

Dans un `.mcp.json`, supprimez la clé concernée sous `mcpServers` à la main. Le Serveur agrégé doit déjà être dans la Config et répondre (vérifiez dans l'UI) avant de retirer l'entrée d'origine, sinon le tool disparaît sans remplaçant.

## 6. Renommer une entrée

Le nom d'un tool exposé est `<entrée>_<tool>`. Renommer une entrée renomme donc tous ses tools : Claude Code les voit sous `mcp__umcp__<nouveau>_<tool>`. Les règles de permission qui visaient l'ancien nom ne s'appliquent plus. Reprenez-les dans `permissions` de `~/.claude/settings.json` ou du projet, par exemple :

```json
{
  "permissions": {
    "allow": ["mcp__umcp__mongo_*"]
  }
}
```

Quelques règles pour écrire ces motifs :

- le séparateur est `_`, et un nom d'entrée ne contient jamais `_` (lettres minuscules, chiffres et tirets seulement). Le premier `_` marque donc toujours la frontière ;
- `mcp__umcp__mongo_*` couvre l'entrée `mongo` mais pas `mongo-write` ;
- Claude Code écarte un tool dont le nom complet dépasse 128 caractères.

## 7. Exploiter le service

Le service est une unit `--user` : elle tourne sous votre compte, pas sous root.

```sh
systemctl --user status umcp
systemctl --user restart umcp
journalctl --user -u umcp -f
curl -s -H "Authorization: Bearer $UMCP_TOKEN" http://127.0.0.1:7337/health
```

- `status` et `restart` sont les deux commandes du quotidien. Il n'y a pas de watchdog en V1 : un Gateway figé ne redémarre pas tout seul, et `restart` le relance à la main.
- Les logs vont dans journald (stdout et stderr du Gateway). `journalctl --user -u umcp -f` les suit en direct.
- `/health` donne l'état du Gateway et de chaque Serveur agrégé. Il demande le Jeton comme le reste de l'API, et répond 401 sans lui.
- Le service redémarre tout seul après un crash (`Restart=on-failure`, une seconde d'attente). Si le port 7337 est déjà pris, le Gateway sort en erreur, et journald garde le message.

**Mise à jour.** Téléchargez le nouveau binaire et relancez son `install`, comme au 1. Depuis le repo, recompilez puis relancez `install` :

```sh
bun run build
dist/umcp install
```

**Désinstallation.** `umcp uninstall` arrête et retire le service et le binaire. Il garde la Config, le Coffre, la clé et l'état, pour qu'une réinstallation reprenne là où on s'était arrêté. `umcp uninstall --purge` efface tout, après confirmation. Les entrées `umcp` dans Claude Code restent : retirez-les avec `claude mcp remove umcp --scope user` (et `--scope local` dans les projets qui en ont une).

**Linger.** Par défaut, le service tourne seulement quand une session est ouverte. Pour qu'il démarre au boot, sans session ouverte :

```sh
loginctl enable-linger "$USER"
loginctl show-user "$USER" -p Linger
```

`install --at-boot` fait la première commande. `uninstall` ne défait jamais le linger, parce que d'autres units peuvent en dépendre. Pour le désactiver, faites-le à la main avec `loginctl disable-linger`.

## 7 bis. Sur macOS

Le binaire macOS arm64 se télécharge depuis la release (voir 1). Depuis le repo, il sort de `bun run build` dans `dist/umcp` sur un Mac, ou dans `dist/umcp-darwin-arm64` quand on construit ailleurs. Son `install` fait alors les mêmes étapes qu'au 1, avec le Keychain et launchd à la place de `systemd-creds` et de systemd :

- la clé maître va dans le Keychain, dans l'item `universal-mcp/universal-mcp-key`, et non dans un credential scellé ;
- le LaunchAgent s'écrit dans `~/Library/LaunchAgents/dev.universal-mcp.umcp.plist`, avec `RunAtLoad` et `KeepAlive`, et se charge par `launchctl bootstrap`. Il pose `UMCP_KEY_SOURCE=keychain`, pour que le service lise sa clé dans le Keychain ;
- `--at-boot` et `--token-to environment.d` n'existent pas sur macOS ; `settings` et `stdout` restent disponibles.

Les logs vont dans `~/Library/Logs/universal-mcp.log` (stdout et stderr) :

```sh
tail -f ~/Library/Logs/universal-mcp.log
launchctl print gui/$(id -u)/dev.universal-mcp.umcp
launchctl kickstart -k gui/$(id -u)/dev.universal-mcp.umcp
```

`print` donne l'état de l'agent, et `kickstart -k` le redémarre. La mise à jour se fait comme au 7. `umcp uninstall` décharge l'agent (`launchctl bootout`) et retire la plist et le binaire. `umcp uninstall --purge` supprime aussi l'item du Keychain : le Coffre devient illisible. Sans `/proc`, `/health` omet `memory.gateway_pss_mib`, et les Serveurs agrégés tournent dans un groupe de process (`"isolation": "process-group"`).

## 8. Docker

Pour faire tourner le Gateway lui-même dans un conteneur, voir [docker.md](docker.md). Cette section concerne les entrées que le Gateway lance par `docker run`.

Une entrée qui lance `docker run` tourne telle qu'écrite. Le Gateway ne la comprend pas en V1, et ne sait pas non plus lui appliquer ses limites.

Prérequis sur le poste :

- Docker installé, et son daemon démarré ;
- votre compte autorisé à lancer `docker` sans `sudo` (le service tourne sous votre compte, pas sous root) ;
- une image épinglée par tag ou par digest. La limite mémoire s'écrit dans `memoryMax` : le Gateway la passe à docker en `-m` et ignore un `-m` écrit dans les `args` (avec un Problème).

Ce qui n'est pas géré par le Gateway :

- le conteneur tourne sous dockerd, hors de la sous-cgroup du serveur. `cgroup.kill` ne l'atteint pas. La RAM affichée dans `/health` est celle de la cgroup du conteneur : elle compte le page cache, et dépasse donc le PSS des autres serveurs ;
- le conteneur n'est donc pas tué avec le serveur ; vérifiez `docker ps` après un arrêt du Gateway ;
- si l'entrée passe `-i`, le conteneur doit s'arrêter quand stdin se ferme. Ce comportement reste à vérifier sur le poste.

## 9. Repli si Claude Code n'envoie pas de progressToken

Pendant un appel long, le Gateway envoie à Claude Code une notification de progression, pour qu'il n'annule pas l'appel au bout de cinq minutes sans réponse. Cette notification passe par le `progressToken` de la requête. Si Claude Code n'en envoie pas, la notification ne sert à rien, et un appel qui dure plus de cinq minutes est annulé par Claude Code.

Ce cas ne se produit que si la recette V0 l'a confirmé. Dans ce cas, relevez le délai d'inactivité de Claude Code dans `env` de `~/.claude/settings.json` :

```json
{
  "env": {
    "CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT": "<valeur>"
  }
}
```

Choisissez une valeur plus haute que le plus long appel attendu. Ne retirez pas la clé `env.UMCP_TOKEN` en éditant ce fichier.

# Brancher Claude Code au Gateway

Cette page suffit pour installer le Gateway sur le poste, brancher Claude Code, choisir un Profil par projet et exploiter le service. Le vocabulaire (Gateway, Session, Serveur agrégé, Profil, Jeton, Agent, Coffre, Config) est défini dans [CONTEXT.md](../CONTEXT.md). Les décisions de fond sont dans [docs/spec.md](spec.md), section 14.

Le Gateway écoute sur `127.0.0.1:7337`. Il n'est joignable que depuis le poste.

## 1. Installer

Depuis la racine du repo, compiler le binaire puis l'installer :

```sh
export PATH="$HOME/.bun/bin:$PATH"
bun run build
dist/umcp install
```

`install` ne fonctionne qu'avec le binaire compilé. Lancé depuis les sources, il s'arrête en affichant un message.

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

## 4. Brancher un autre Agent

Un Agent (Codex, un script CI, un autre poste) a son propre Jeton, pour que ses appels soient identifiés dans les logs et dans l'UI, et pour pouvoir le révoquer seul.

1. Dans l'UI, créez un Jeton avec un nom en minuscules, chiffres et tirets, 32 caractères au plus (par exemple `codex`). Sa valeur ne s'affiche qu'une fois : copiez-la tout de suite.
2. Dans l'environnement de l'Agent, mettez cette valeur dans `UMCP_TOKEN`, sous le même nom de variable.
3. Ajoutez l'entrée de l'Agent, avec le même `http://127.0.0.1:7337/mcp` ou `/mcp/<profil>`, et le même header `Authorization: Bearer ${UMCP_TOKEN}`.

Tous les Jetons donnent les mêmes droits. Le Jeton sert seulement à savoir qui fait l'appel. Pour retirer un Agent, révoquez son Jeton dans l'UI. Les autres Agents ne sont pas touchés.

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

**Mise à jour.** Dans le repo, recompilez puis relancez `install` :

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

## 8. Docker

Une entrée qui lance `docker run` tourne telle qu'écrite. Le Gateway ne la comprend pas en V1, et ne sait pas non plus lui appliquer ses limites.

Prérequis sur le poste :

- Docker installé, et son daemon démarré ;
- votre compte autorisé à lancer `docker` sans `sudo` (le service tourne sous votre compte, pas sous root) ;
- la limite mémoire écrite dans les `args` de l'entrée, avec `-m`, et une image épinglée par tag ou par digest.

Ce qui n'est pas géré par le Gateway :

- le conteneur tourne sous dockerd, hors de la sous-cgroup du serveur. `memoryMax` ne le limite pas, et la RAM affichée dans `/health` ne le compte pas ;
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

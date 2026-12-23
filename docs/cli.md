# Les entrées en CLI, par mcp2cli

Une entrée de la Config peut aussi se piloter comme une commande shell. L'Agent lance `grafana --list` puis `grafana <tool> --help` quand il en a besoin, au lieu de charger les schémas des tools dans son contexte. La comparaison des tokens entre les deux voies est dans [docs/research/tokens-cli.md](research/tokens-cli.md). Le vocabulaire (Gateway, Session, Profil, Masque, Jeton, Agent, Nom exposé) est défini dans [CONTEXT.md](../CONTEXT.md).

La commande passe par [mcp2cli](https://github.com/knowsuchagency/mcp2cli), qui parle `2026-07-28` depuis sa version 4.3.0. Les sections 1 à 5 branchent une première entrée, `grafana`. La section 6 donne ce qui change pour `coolify`, `heroku`, `mongo` et `react-render-profile`.

L'entrée `umcp` de Claude Code reste en place : les deux chemins coexistent, et un tool de `confirmTools` ne passe que par elle (section 5).

## 1. Installer mcp2cli

En version épinglée, par un outil qui l'installe pour de bon :

```sh
uv tool install mcp2cli==4.3.0
# ou
go install github.com/knowsuchagency/mcp2cli/v4@v4.3.0
```

Pas de `uvx mcp2cli` : `uvx` lance le binaire depuis un cache qu'uv peut vider, et le shim de la section 3 ne le trouverait plus. Vérifiez que `mcp2cli --version` affiche `mcp2cli 4.3.0`.

## 2. Créer le bake

Un bake est une connexion enregistrée par mcp2cli, appelée ensuite par `mcp2cli @grafana`.

```sh
mcp2cli bake create grafana \
  --mcp http://127.0.0.1:7337/mcp \
  --auth-header "Authorization:env:UMCP_AUTH" \
  --include "grafana-*" \
  --transport streamable \
  --protocol 2026-07-28 \
  --description "Grafana par le Gateway universal-mcp"
```

- `--auth-header` nomme une variable, jamais une valeur. mcp2cli prend la variable comme valeur entière de l'en-tête : `UMCP_AUTH` doit donc contenir `Bearer <jeton>`, et c'est le shim qui la pose à partir de `UMCP_TOKEN`.
- `--include` garde les tools de l'entrée. mcp2cli met les Noms exposés en kebab-case (`grafana_query_loki_logs` devient `grafana-query-loki-logs`), d'où le tiret dans le motif. Quand le nom d'une autre entrée prolonge celui-ci, il faut aussi un `--exclude` (section 6).
- `--protocol 2026-07-28` évite à chaque appel l'essai d'`initialize` que le Gateway refuse.
- L'URL n'est qu'une valeur par défaut : le shim passe la sienne à chaque appel.

`mcp2cli bake show grafana` affiche la config du bake. Elle ne contient que `env:UMCP_AUTH`, aucune valeur de Jeton.

## 3. Écrire le shim

Le shim remplace le wrapper de `mcp2cli bake install` : il choisit le Profil, construit l'URL et pose l'en-tête. Copiez-le dans `~/.local/bin/grafana`, puis `chmod +x ~/.local/bin/grafana`. `~/.local/bin` doit être dans le `PATH`.

```sh
#!/bin/sh
set -eu

profile=${UMCP_PROFILE:-}
case ${1:-} in
--profile)
	if [ $# -lt 2 ]; then
		echo "grafana: --profile needs a Profile name" >&2
		exit 2
	fi
	profile=$2
	shift 2
	;;
--profile=*)
	profile=${1#--profile=}
	shift
	;;
esac

: "${UMCP_TOKEN:?grafana: set UMCP_TOKEN to a Gateway Jeton}"
# mcp2cli sends the variable as the whole header value, scheme included.
UMCP_AUTH="Bearer $UMCP_TOKEN"
export UMCP_AUTH

url=${UMCP_URL:-http://127.0.0.1:7337}/mcp${profile:+/$profile}

refresh=
for arg in "$@"; do
	if [ "$arg" = --refresh ]; then refresh=--refresh; fi
done

# A Profile without the entry answers an empty list, which reads as "grafana has no tools".
if ! listed=$(mcp2cli @grafana --mcp "$url" $refresh --list --json 2>&1); then
	case $listed in
	*"HTTP 404"*)
		echo "grafana: the Gateway has no Profile named ${profile:-?}" >&2
		;;
	*) printf '%s\n' "$listed" >&2 ;;
	esac
	exit 1
fi
if [ "$listed" = "[]" ]; then
	echo "grafana: the ${profile:-default} Profile does not include the grafana entry; pick another with --profile <name>, or --profile all" >&2
	exit 1
fi

exec mcp2cli @grafana --mcp "$url" "$@"
```

Il lit :

- `UMCP_TOKEN`, le Jeton de l'Agent (voir [docs/branchement.md](branchement.md), section 2) ;
- `--profile <p>` en premier argument, sinon `UMCP_PROFILE`. L'URL devient `/mcp/<p>`, ou `/mcp` sans Profil ;
- `UMCP_URL`, pour un autre Gateway que `http://127.0.0.1:7337`.

Avant chaque commande, il demande la liste des tools de l'entrée. Si le Profil n'existe pas, ou ne contient pas l'entrée, il le dit et sort en erreur au lieu d'afficher une liste vide. mcp2cli réutilise cette liste pendant une heure : après un changement de Profil ou de Masque, ajoutez `--refresh` une fois.

## 4. Écrire le skill

Le skill dit à l'Agent que la commande existe et quand s'en servir. Copiez-le dans `~/.claude/skills/grafana/SKILL.md` :

```markdown
---
name: grafana
description: Use for any question about a service's logs or errors in Loki, Prometheus metrics, Grafana dashboards and panels, alert rules, datasources, incidents, OnCall or Sift. It runs the `grafana` shell command, which replaces the mcp__umcp__grafana_* tools of the universal-mcp Gateway; load this skill before reaching for any of them.
---

# grafana

Each call loads no tool schema into the context, so prefer `grafana` to the `mcp__umcp__grafana_*` tools.

1. `grafana --list` lists the tools. `grafana --search loki --list` narrows the list.
2. `grafana <tool> --help` shows a tool's flags. Copy the tool name from the list, prefix included: `grafana grafana-query-loki-logs --help`.
3. `grafana <tool> --flag value` calls it. For a body that has no flag, pass `--req-json '{...}'`.

Global flags go before the tool name: `grafana --head 20 <tool> ...` keeps the first 20 records of a result that is an array, and `grafana --json <tool> ...` prints the whole result.

The command sees the default Profile of the Gateway. `grafana --profile <name> ...` targets another one, and `--profile all` reaches a tool the Profile masks.

A tool that needs a confirmation fails with `confirmation_required`. Only the MCP tool can run it, so ask the user before calling it that way.
```

La description commence par les demandes qui doivent le déclencher, et dit qu'elle remplace les tools MCP de l'entrée. Avec une description qui commençait par la commande, l'Agent prenait encore une fois sur deux les tools `mcp__umcp__grafana_*` trouvés par ToolSearch.

## 5. Profils, Masques et `confirmTools`

Sans `--profile`, le shim voit ce que voit l'entrée `umcp` sur `/mcp` : le Profil par défaut s'il est activé, Masques compris. `--profile all` montre aussi les tools masqués. Un Masque n'est pas une frontière de sécurité, tous les Jetons ont les mêmes droits ; il suffit donc de le contourner explicitement.

Un tool listé dans `confirmTools` est refusé par le CLI, avec l'erreur `confirmation_required`. mcp2cli ne déclare pas l'élicitation, et le Gateway refuse alors l'appel plutôt que de prendre le silence pour un oui. C'est voulu : un tool confirmé ne passe que par l'entrée MCP, dont la Session sait demander la confirmation.

Les règles de permission de Claude Code sur `mcp__umcp__*` ne couvrent pas la commande, qui passe par Bash. Un tool refusé par une règle `deny` côté MCP reste donc appelable par le shim. Pour le bloquer aussi là, mettez-le dans le `confirmTools` de son entrée, sous le nom que lui donne le serveur (`export`, sans le préfixe `mongo_`) : le Gateway le refuse alors au shim, qui ne déclare pas l'élicitation. Une règle `Bash(mongo mongo-export *)` ne suffit pas, elle laisse passer `mongo --json mongo-export`.

## 6. Les autres entrées

Chaque entrée a son bake, son shim et son skill, tirés de ceux de `grafana` :

| Entrée | Commande et bake | Mot pour `--search` | Tool d'exemple |
| --- | --- | --- | --- |
| `coolify` | `coolify` | `deployment` | `coolify-list-deployments` |
| `heroku` | `umcp-heroku` | `logs` | `heroku-get-app-logs` |
| `mongo` | `mongo` | `index` | `mongo-find` |
| `react-render-profile` | `react-render-profile` | `memo` | `react-render-profile-get-render-summary` |

### Le nom de la commande

La commande porte le nom de l'entrée, sauf si ce nom est déjà pris : lancez `command -v <entrée>` avant d'écrire le shim. C'est le cas de `heroku`, le CLI de Heroku. Un shim `~/.local/bin/heroku` passerait devant lui dans le `PATH`, d'où `umcp-heroku`. Le bake prend le même nom que la commande, parce que mcp2cli l'écrit dans l'aide de chaque tool (`usage: umcp-heroku heroku-list-apps`) et que l'Agent recopie cette ligne.

### Quand le nom d'une entrée en prolonge un autre

Le motif `mongo-*` prend aussi les tools de `mongo-write`, puisque `mongo-write-insert-many` commence par `mongo-`. Le bake de l'entrée au nom le plus court exclut donc l'autre :

```sh
--include "mongo-*" --exclude "mongo-write-*"   # bake mongo
--include "mongo-write-*"                       # bake mongo-write
```

Le bake de `mongo-write` n'exclut rien. Pour plusieurs entrées à exclure, `--exclude` prend une liste séparée par des virgules. L'`--exclude` du bake `mongo` peut rester même si `mongo-write` n'est pas dans la Config.

### Les bakes et les shims

```sh
bake() {
  name=$1
  shift
  mcp2cli bake create "$name" \
    --mcp http://127.0.0.1:7337/mcp \
    --auth-header "Authorization:env:UMCP_AUTH" \
    --transport streamable \
    --protocol 2026-07-28 \
    --description "$name par le Gateway universal-mcp" \
    "$@"
}
bake coolify --include "coolify-*"
bake umcp-heroku --include "heroku-*"
bake mongo --include "mongo-*" --exclude "mongo-write-*"
bake react-render-profile --include "react-render-profile-*"

cd ~/.local/bin
for name in coolify mongo react-render-profile; do
  sed "s/grafana/$name/g" grafana > "$name"
done
# La commande et l'entrée n'ont pas le même nom : le message d'erreur garde celui de l'entrée.
sed -e 's/the grafana entry/the heroku entry/' -e 's/grafana/umcp-heroku/g' grafana > umcp-heroku
chmod +x coolify mongo react-render-profile umcp-heroku
```

### Les skills

Copiez le skill de la section 4 dans `~/.claude/skills/<entrée>/SKILL.md`. Dans le corps, remplacez la commande, le préfixe `mcp__umcp__grafana_`, le mot de `--search` et le tool d'exemple par ceux du tableau. Puis prenez l'en-tête de l'entrée ci-dessous, et ajoutez à la fin du corps le texte qui le suit. Une description ne doit pas contenir de deux-points suivi d'une espace : le YAML de l'en-tête deviendrait invalide.

`coolify` :

```markdown
---
name: coolify
description: Use for any question about Coolify, such as the state of a deployment, an application's logs or environment variables, its databases, services, servers, projects and scheduled tasks, and to deploy, restart or stop one. It runs the `coolify` shell command, which replaces the mcp__umcp__coolify_* tools of the universal-mcp Gateway; load this skill before reaching for any of them.
---
```

```markdown
The plain output is already JSON, ready for `jq`. `--json` wraps it in an MCP envelope, as text.

Most of these tools act on live apps. Before a tool that deploys, stops, restarts, edits or deletes, ask the user, unless they asked for that action.
```

`heroku` :

```markdown
---
name: heroku
description: Use for any question about Heroku, such as an app's logs, dynos, add-ons, Postgres state, pipelines and maintenance, and to scale, restart or deploy an app. It runs the `umcp-heroku` shell command, which replaces the mcp__umcp__heroku_* tools of the universal-mcp Gateway; load this skill before reaching for any of them or for the `heroku` CLI.
---
```

```markdown
`heroku` without the prefix is the CLI of Heroku, with its own login. Do not use it in place of `umcp-heroku`.

Most of these tools act on live apps. Before a tool that deploys, stops, restarts, edits or deletes, ask the user, unless they asked for that action.
```

`mongo` :

```markdown
---
name: mongo
description: Use to read data in MongoDB, to find or count documents, run an aggregation, look at a collection's schema or indexes, explain a slow query, list databases and collections. It runs the `mongo` shell command, which replaces the mcp__umcp__mongo_* tools of the universal-mcp Gateway; load this skill before reaching for any of them.
---
```

```markdown
Start with `mongo mongo-list-connections`: the tools that read a database take one of its ids in `--connection-id`. `--filter`, `--projection` and `--sort` take a JSON object, in single quotes. The plain output is text; `mongo --json <tool> ... | jq .structuredContent` gives JSON.
```

`react-render-profile` :

```markdown
---
name: react-render-profile
description: Use to analyze a React DevTools Profiler export (.json), for the slowest components, wasted re-renders, what triggered a commit, memoization and React Compiler advice, hydration and Suspense problems. It runs the `react-render-profile` shell command, which replaces the mcp__umcp__react-render-profile_* tools of the universal-mcp Gateway; load this skill before reaching for any of them.
---
```

```markdown
`--profile-path` takes an absolute path. The Gateway reads the file itself and does not see `/tmp`: copy an export from there into the home first.
```

Le Gateway installé par `umcp install` a son propre `/tmp` (`PrivateTmp=yes`), d'où la consigne du skill `react-render-profile` sur le chemin de l'export.

## 7. Vérifier

```sh
grafana --list                         # les tools de l'entrée, et seulement eux
grafana grafana-list-datasources       # un appel
grafana --profile all --list           # les tools masqués en plus
grafana --profile <sans-grafana> --list   # message clair, code de sortie 1
mcp2cli bake show grafana              # aucune valeur de Jeton
```

Dans une Session Claude Code neuve, une question sur les logs Loki d'un service doit charger le skill `grafana` puis lancer la commande `grafana`, sans appeler de tool `mcp__umcp__grafana_*`.

Pour les autres entrées, `<commande> --list` ne montre que les tools de l'entrée, et un appel sans effet de bord renvoie les mêmes données que le même tool par l'entrée MCP :

```sh
coolify coolify-list-projects
umcp-heroku heroku-list-teams
mongo mongo-list-connections
react-render-profile react-render-profile-get-render-summary --profile-path ~/profile.json
```

La forme peut différer : quand un tool renvoie aussi un `structuredContent`, Claude Code montre celui-ci, et le shim montre le texte. `--json` donne les deux.

Dans une Session neuve, ces demandes doivent charger le skill de l'entrée puis lancer sa commande :

- « Quel est l'état du dernier déploiement de l'application X sur Coolify ? »
- « Quels add-ons sont installés sur l'app Heroku X ? »
- « Quels index existent sur les collections de la base X, connexion Y ? »
- « Quels composants sont les plus lents dans l'export du React Profiler ~/profile.json ? »

## 8. Retirer

```sh
rm ~/.local/bin/grafana
rm -r ~/.claude/skills/grafana
mcp2cli bake remove grafana
# de même pour les autres entrées ; pour heroku, la commande et le bake s'appellent umcp-heroku
uv tool uninstall mcp2cli   # quand plus aucune entrée ne l'utilise
```

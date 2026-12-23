# Les entrées en CLI, par mcp2cli

Une entrée de la Config peut aussi se piloter comme une commande shell. L'Agent lance `grafana --list` puis `grafana <tool> --help` quand il en a besoin, au lieu de charger les schémas des tools dans son contexte. La mesure de base est dans [docs/research/tokens-cli.md](research/tokens-cli.md). Le vocabulaire (Gateway, Session, Profil, Masque, Jeton, Agent, Nom exposé) est défini dans [CONTEXT.md](../CONTEXT.md).

La commande passe par [mcp2cli](https://github.com/knowsuchagency/mcp2cli), qui parle `2026-07-28` depuis sa version 4.3.0. Cette page branche une seule entrée, `grafana`. Pour une autre entrée, on remplace `grafana` partout.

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
- `--include` garde les tools de l'entrée. mcp2cli met les Noms exposés en kebab-case (`grafana_query_loki_logs` devient `grafana-query-loki-logs`), d'où le tiret dans le motif. Quand une entrée en prolonge une autre (`mongo` et `mongo-write`), le bake de la plus courte ajoute `--exclude "mongo-write-*"`.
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

## 6. Vérifier

```sh
grafana --list                         # les tools de l'entrée, et seulement eux
grafana grafana-list-datasources       # un appel
grafana --profile all --list           # les tools masqués en plus
grafana --profile <sans-grafana> --list   # message clair, code de sortie 1
mcp2cli bake show grafana              # aucune valeur de Jeton
```

Dans une Session Claude Code neuve, une question sur les logs Loki d'un service doit charger le skill `grafana` puis lancer la commande `grafana`, sans appeler de tool `mcp__umcp__grafana_*`.

## 7. Retirer

```sh
rm ~/.local/bin/grafana
rm -r ~/.claude/skills/grafana
mcp2cli bake remove grafana
uv tool uninstall mcp2cli   # quand plus aucune entrée ne l'utilise
```

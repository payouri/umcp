# Tokens d'un Agent : entrée MCP contre CLI

Ce rapport mesure ce qu'un Agent dépense en tokens pour atteindre les tools du Gateway, d'abord par l'entrée MCP telle qu'elle est aujourd'hui, puis par les shims mcp2cli. Il sert à décider, entrée par entrée, si un Serveur agrégé doit rester visible côté MCP ou passer par le CLI.

Cette version ne contient que la mesure de base, par l'entrée MCP. L'entrée MCP de Claude Code et la Config du Gateway n'ont pas changé pendant la mesure.

## Méthode

Le script `tools/measure/tokens.py` lance chaque tâche dans Claude Code en mode headless (`claude -p --output-format stream-json`) et relève l'usage de chaque appel à l'API. Les relevés bruts sont dans `tokens-cli-mcp-base.jsonl`, un objet par run, sans aucun contenu : des noms de tools, des nombres de tokens, des coûts.

Chaque run part d'un dossier vide, sans les réglages, hooks, plugins ni serveurs MCP de l'utilisateur (`--setting-sources ""`, `--strict-mcp-config`). Seule l'entrée `umcp` est branchée, sur `/mcp`, donc sur le Profil `all` tant que le Profil par défaut est désactivé. Tool search est actif : les 238 tools sont différés, et l'Agent charge leurs schémas par ToolSearch.

La variante `mcp` autorise ToolSearch, les tools `mcp__umcp__*` et les outils intégrés en lecture seule (Read, Grep, Glob). Ces trois-là comptent : Claude Code enregistre un gros résultat de tool dans un fichier et n'en montre qu'un aperçu, que l'Agent relit avec Read ou Grep. Sans eux, l'Agent contourne le fichier par d'autres tools (18 appels au lieu de 8 sur la tâche Coolify lors d'un essai). Bash est exclu, pour que le MCP reste le seul accès aux données.

Le contexte d'un appel vaut `input + cache_creation + cache_read`. Les postes du rapport :

| Poste | Ce qu'il compte |
|---|---|
| Au départ | Le contexte du premier appel, moins celui d'un run témoin qui a le même prompt et les mêmes outils intégrés, sans MCP. C'est ce que l'accès au Gateway coûte avant tout appel : la définition de ToolSearch et les noms des tools différés. |
| Schémas | Ce que les résultats de ToolSearch ajoutent au contexte : les schémas chargés en cours de Session. |
| Résultats | Ce que les résultats des autres tools ajoutent au contexte, y compris les relectures par Read ou Grep d'un résultat enregistré dans un fichier. |
| Contexte final | La taille du contexte à la fin de la tâche. |
| Input cumulé | La somme des contextes de tous les appels : ce que le modèle relit au total, cache compris. |
| Coût | Le coût affiché par Claude Code pour le run. |

Ce qu'un appel ajoute au suivant, moins la sortie du modèle, vient des résultats des tools qu'il a appelés. Quand un appel en appelle plusieurs, le surplus est réparti au prorata de leur taille en caractères.

## Tâches

Trois tâches en lecture seule, dans `tools/measure/tokens-tasks.json` :

- `loki-errors` : les lignes d'erreur du service `demo-app` dans Loki sur 24 h, résumées.
- `mongo-recent` : sur `main`, le nombre de documents de `app.notes` créés en 30 jours, et l'`_id` et la date des 5 plus récents.
- `coolify-deploy` : l'état et l'heure de fin du dernier déploiement de l'application `demo-app:prod`.

Chaque tâche tourne 3 fois. Les tableaux donnent la médiane des runs aboutis.

## Résultats : entrée MCP

Mesuré le 21 décembre 2026, avec Claude Code 2.1.348 et `claude-opus-5-5`. Tous les runs ont abouti.

| Tâche | Runs ok | Appels | Au départ | Schémas | Résultats | Contexte final | Input cumulé | Coût |
|---|---|---|---|---|---|---|---|---|
| loki-errors | 3/3 | 9 | 6 078 | 1 986 | 13 277 | 27 652 | 176 463 | 0.279 $ |
| mongo-recent | 3/3 | 4 | 6 080 | 6 005 | 980 | 19 560 | 68 312 | 0.152 $ |
| coolify-deploy | 3/3 | 8 | 6 076 | 710 | 5 438 | 18 424 | 118 093 | 0.169 $ |

Par tool (médiane des runs ; 0 pour un tool que moins de la moitié des runs a appelé) :

| Tâche | Tool | Appels | Tokens |
|---|---|---|---|
| loki-errors | `grafana_query_loki_logs` | 5 | 11 974 |
| loki-errors | ToolSearch | 1 | 1 986 |
| loki-errors | `grafana_list_loki_label_values` | 1 | 1 102 |
| loki-errors | `grafana_list_loki_label_names` | 1 | 111 |
| loki-errors | `grafana_list_datasources` | 1 | 90 |
| mongo-recent | ToolSearch | 1 | 6 005 |
| mongo-recent | `mongo_aggregate` | 1 | 679 |
| mongo-recent | `mongo_collection-schema` | 1 | 298 |
| coolify-deploy | Grep (sur le résultat enregistré de `coolify_list_applications`) | 2 | 3 864 |
| coolify-deploy | `coolify_list_applications` (aperçu) | 1 | 1 014 |
| coolify-deploy | ToolSearch | 2 | 710 |
| coolify-deploy | `coolify_list_deployments_by_application` | 2 | 307 |
| coolify-deploy | `coolify_list_deployments` | 1 | 91 |

Ce qu'on en lit :

- L'accès au Gateway coûte environ 6 080 tokens avant tout appel, quelle que soit la tâche : la définition de ToolSearch et les noms des 238 tools différés, soit environ 25 tokens par tool. Ce poste se paie à chaque Session, même sans aucun appel au Gateway.
- Le chargement des schémas dépend du Serveur agrégé. Sur mongo, un seul ToolSearch coûte 6 000 tokens, autant que tout le poste « au départ », parce que les schémas de `mongo_aggregate` et `mongo_find` sont longs. Sur Coolify et Grafana, les schémas restent sous 2 000 tokens.
- Les résultats pèsent le plus quand l'Agent ne peut pas filtrer. Sur Loki, cinq appels à `query_loki_logs` font 12 000 tokens, presque la moitié du contexte final. Sur Coolify, le résultat de `list_applications` (87 Ko) est enregistré dans un fichier par Claude Code ; l'Agent n'en voit qu'un aperçu, puis le fouille avec Grep, ce qui coûte encore près de 3 900 tokens.
- Ces trois postes correspondent à ce que le CLI peut changer : des skills à la place des noms différés, `--help` à la place des schémas, et un filtre `jq` ou `--head` sur les résultats. La colonne CLI dira de combien.

## Limites

- Le run d'un Agent varie : le nombre d'appels et les tools choisis changent d'un run à l'autre. Trois runs par tâche donnent un ordre de grandeur, pas une mesure fine.
- La répartition au prorata des tailles est une approximation quand un appel lance plusieurs tools à la fois.
- Une vraie Session porte aussi les skills, les CLAUDE.md et les autres serveurs MCP de l'utilisateur. Le témoin les retire des deux côtés : le poste « au départ » ne compte que le Gateway.
- Les sorties du modèle (réponses, raisonnement) ne sont pas comptées dans les postes, seulement dans le contexte final et l'input cumulé.

## Reproduire

```sh
python3 -I tools/measure/tokens.py --tasks tools/measure/tokens-tasks.json --runs 3 \
    --json docs/research/tokens-cli-mcp-base.jsonl
python3 -I tools/measure/tokens.py --summarize docs/research/tokens-cli-mcp-base.jsonl
```

Le script demande `UMCP_TOKEN` dans l'environnement et un Gateway qui écoute sur `127.0.0.1:7337`. `--raw-dir` garde le flux brut de chaque run pour le débogage ; ces fichiers contiennent les réponses et les résultats, ils ne se commitent pas.

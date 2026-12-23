# Tokens d'un Agent : entrée MCP contre CLI

Ce rapport mesure ce qu'un Agent dépense en tokens pour atteindre les tools du Gateway, d'abord par l'entrée MCP telle qu'elle est aujourd'hui, puis par les shims mcp2cli. Il sert à décider, entrée par entrée, si un Serveur agrégé doit rester visible côté MCP ou passer par le CLI.

La comparaison a été mesurée le 23 décembre 2026. L'entrée MCP de Claude Code, la Config du Gateway, les shims et les skills n'ont pas changé pour la mesure. La version de Claude Code et le modèle ayant changé depuis la base du 21 décembre, l'entrée MCP a été remesurée le même jour que le CLI.

La conclusion est [en fin de rapport](#conclusion--lécart-par-entrée).

## Méthode

Le script `tools/measure/tokens.py` lance chaque tâche dans Claude Code en mode headless (`claude -p --output-format stream-json`) et relève l'usage de chaque appel à l'API. Les relevés bruts sont des fichiers `.jsonl`, un objet par run, sans aucun contenu : des noms de tools, des nombres de tokens, des coûts.

Chaque run part d'un dossier neuf, sans les réglages, hooks, plugins ni serveurs MCP de l'utilisateur (`--strict-mcp-config`).

Les deux voies ont chacune leur variante dans le script :

| Variante | Accès au Gateway | Outils intégrés | Réglages |
|---|---|---|---|
| `mcp` | La seule entrée `umcp`, sur `/mcp`, donc sur le Profil `all` tant que le Profil par défaut est désactivé. Tool search est actif : les tools sont différés et l'Agent charge leurs schémas par ToolSearch. | ToolSearch, Read, Grep, Glob | aucun (`--setting-sources ""`) |
| `cli` | Aucun serveur MCP. Les cinq shims de [docs/cli.md](../cli.md) dans le `PATH`, et leurs cinq skills copiés dans le dossier du run. | Bash, Skill, Read, Grep, Glob | ceux du dossier du run (`--setting-sources project`) |

Les outils de lecture comptent : Claude Code enregistre un gros résultat de tool dans un fichier et n'en montre qu'un aperçu, que l'Agent relit avec Read ou Grep. Sans eux, l'Agent contourne le fichier par d'autres tools (18 appels au lieu de 8 sur la tâche Coolify lors d'un essai de la base). Bash est exclu de la variante `mcp`, pour que le MCP reste le seul accès aux données.

Chaque tâche nomme ses tools de lecture, et eux seuls sont autorisés des deux côtés : `mcp__umcp__<nom>` en `mcp`, `Bash(<commande> <nom>:*)` en `cli`, avec `--list` et `--search`. Claude Code autorise de lui-même les filtres en lecture comme `grep`, `head` et `cut`. Tout le reste est refusé, `jq` compris.

Le contexte d'un appel vaut `input + cache_creation + cache_read`. Les postes du rapport :

| Poste | Ce qu'il compte |
|---|---|
| Au départ | Le contexte du premier appel, moins celui d'un run témoin qui a le même prompt et les mêmes outils intégrés, sans accès au Gateway. En `mcp` : la définition de ToolSearch, les noms des tools différés et les instructions du Gateway. En `cli` : les cinq lignes de la liste des skills. |
| Schémas | Ce que l'Agent lit en cours de Session pour apprendre à appeler un tool. En `mcp` : les résultats de ToolSearch. En `cli` : le corps du skill chargé, les sorties de `--list` et `--search`, celles de `--help` et `--schema`. |
| Résultats | Ce que les autres résultats ajoutent au contexte, y compris les relectures par Read ou Grep d'un résultat enregistré dans un fichier. |
| Contexte final | La taille du contexte à la fin de la tâche. |
| Input cumulé | La somme des contextes de tous les appels : ce que le modèle relit au total, cache compris. |
| Coût | Le coût affiché par Claude Code pour le run. |

Ce qu'un appel ajoute au suivant, moins la sortie du modèle, vient des résultats des tools qu'il a appelés. La sortie est celle des événements partiels du flux : l'usage des messages complets la sous-estime. Pour les 18 runs, sa somme est égale au total que Claude Code annonce en fin de run. Quand un appel en appelle plusieurs, le surplus est réparti au prorata de leur taille en caractères. En `cli`, une même commande Bash enchaîne souvent `--help` et un appel : le script relance alors le `--list` ou le `--help`, et compte pour la découverte les lignes du résultat qui s'y retrouvent.

Le témoin de la variante `cli` pèse environ 5 100 tokens de plus que celui de la variante `mcp` : les définitions de Bash et de Skill, et les skills livrés avec Claude Code. Une vraie Session les porte quelle que soit la voie. Pour comparer les contextes d'une variante à l'autre, il faut donc retrancher le témoin (colonnes « net »).

## Tâches

Trois tâches en lecture seule, dans `tools/measure/tokens-tasks.json` :

- `loki-errors` : les lignes d'erreur du service `demo-app` dans Loki sur 24 h, résumées.
- `mongo-recent` : sur `main`, le nombre de documents de `app.notes` créés en 30 jours, et l'`_id` et la date des 5 plus récents.
- `coolify-deploy` : l'état et l'heure de fin du dernier déploiement de l'application `demo-app:prod`.

Les noms du service, de la connexion, de la base et de l'application ont été remplacés pour la publication, ici et dans `tokens-tasks.json`. Les mesures ont tourné sur les vrais. Pour les reproduire, mettre d'abord les noms de ses propres cibles dans ce fichier.

Chaque tâche tourne 3 fois. Les tableaux donnent la médiane des runs aboutis.

## Résultats

Claude Code 2.1.354 et `claude-opus-5-6` pour les deux voies. Les 18 runs ont abouti. Les relevés sont dans `tokens-cli-mcp.jsonl`, `tokens-cli-shims.jsonl` et `tokens-cli-entries.jsonl`.

### Les trois postes

| Tâche | Poste | MCP | CLI | CLI moins MCP |
|---|---|---|---|---|
| loki-errors | Au départ | 6 076 | 656 | −5 420 |
| | Schémas | 3 021 | 2 453 | −568 |
| | Résultats | 13 112 | 7 725 | −5 387 |
| mongo-recent | Au départ | 6 076 | 654 | −5 422 |
| | Schémas | 5 899 | 3 865 | −2 034 |
| | Résultats | 687 | 2 586 | +1 899 |
| coolify-deploy | Au départ | 6 080 | 652 | −5 428 |
| | Schémas | 450 | 1 624 | +1 174 |
| | Résultats | 8 824 | 2 238 | −6 586 |

### La Session entière

| Tâche | Variante | Appels | Trois postes | Contexte final net | Input cumulé net | Contexte final | Input cumulé | Coût |
|---|---|---|---|---|---|---|---|---|
| loki-errors | mcp | 8 | 22 209 | 24 990 | 104 905 | 31 096 | 153 753 | 0.295 $ |
| loki-errors | cli | 7 | 10 838 | 13 411 | 37 659 | 24 658 | 116 388 | 0.221 $ |
| mongo-recent | mcp | 4 | 12 662 | 13 670 | 43 942 | 19 801 | 68 466 | 0.156 $ |
| mongo-recent | cli | 7 | 7 208 | 8 976 | 34 586 | 20 252 | 113 518 | 0.173 $ |
| coolify-deploy | mcp | 7 | 15 352 | 17 111 | 67 589 | 23 208 | 110 268 | 0.205 $ |
| coolify-deploy | cli | 12 | 4 493 | 7 904 | 49 207 | 19 146 | 184 111 | 0.210 $ |

Net du témoin, le CLI prend moins de contexte sur les trois tâches. Le coût affiché ne baisse que sur Loki. Il est un peu plus haut sur mongo et sur Coolify, où le CLI fait plus d'appels, et chacun relit les 5 100 tokens de témoin en plus. Le script ne permet pas de retrancher ce témoin d'un coût.

### Ce que le CLI coûte en plus

| Tâche | Skills dans la liste | Corps du skill | `--list` et `--search` | `--help` et `--schema` | Appels refusés |
|---|---|---|---|---|---|
| loki-errors | 656 | 408 | 1 265 | 778 | 1 |
| mongo-recent | 654 | 508 | 593 | 2 765 | 0 |
| coolify-deploy | 652 | 497 | 980 | 148 | 3 |

Chaque case est la médiane de son poste, leur somme peut donc s'écarter un peu de la colonne « Schémas ».

- La liste des skills se paie à chaque Session : environ 130 tokens par entrée.
- La découverte (`--list`, `--help`) pèse entre 1 100 et 3 500 tokens par run, à ajouter au corps du skill. Sur mongo, l'aide des tools pèse à elle seule 2 765 tokens, contre 5 899 pour les schémas chargés en MCP.
- Le CLI ne réduit pas toujours les résultats. Il en lit 5 400 tokens de moins qu'en MCP sur Loki et 6 600 de moins sur Coolify, mais 1 900 de plus sur mongo.
- Le CLI fait plus d'appels sur mongo (7 contre 4) et sur Coolify (12 contre 7).

## Par entrée

`tokens.py --by-entry` lit le premier contexte avec et sans chaque entrée, sans lancer de tâche : en `mcp` en retirant ses tools de la liste, en `cli` en ajoutant son seul skill.

| Entrée | Tools | Au départ, MCP | Au départ, CLI |
|---|---|---|---|
| grafana | 65 | 1 334 | 131 |
| mongo | 17 | 303 | 124 |
| coolify | 110 | 2 076 | 132 |
| heroku | 33 | 613 | 141 |
| react-render-profile | 13 | 326 | 145 |
| Les cinq ensemble | 238 | 6 076 | 656 |

En MCP, les cinq entrées font 4 652 tokens. Les 1 424 restants sont communs : la définition de ToolSearch et les instructions du Gateway.

## Conclusion : l'écart par entrée

Un écart négatif est en faveur du CLI. « Au départ » se paie à chaque Session, qu'elle se serve de l'entrée ou non. « En cours de Session » (schémas et résultats) ne se paie que quand elle s'en sert, et vient d'une seule tâche par entrée.

| Entrée | Au départ, à chaque Session | En cours de Session, sur la tâche | Tâche |
|---|---|---|---|
| grafana | −1 203 | −5 955 | loki-errors |
| mongo | −179 | −32 | mongo-recent |
| coolify | −1 944 | −5 433 | coolify-deploy |
| heroku | −472 | non mesuré | aucune |
| react-render-profile | −181 | non mesuré | aucune |

L'écart en cours de Session compare la médiane, par variante, de la somme schémas et résultats de chaque run. La part commune de 1 424 tokens ne revient à aucune entrée. Ce qu'il en reste quand une partie des entrées est masquée n'a pas été mesuré.

La décision de masquer une entrée côté MCP se prend à part.

## Limites

- Le run d'un Agent varie : le nombre d'appels et les tools choisis changent d'un run à l'autre. Sur Loki, la somme schémas et résultats va de 10 399 à 18 059 tokens en MCP, de 7 032 à 12 569 en CLI. Sur Coolify, de 4 556 à 9 746 en MCP, de 3 795 à 6 862 en CLI. Trois runs par tâche donnent un ordre de grandeur, et les −32 tokens de mongo valent une égalité.
- Les tâches lisent des données vivantes, qui changent d'une mesure à l'autre.
- Le script ne note pas les réponses : un run « abouti » est un run terminé sans erreur. Les deux voies ne font pas toujours le même travail : sur mongo, l'Agent a poussé le comptage plus loin dans les trois runs du CLI, et dans un seul run du MCP. Une partie des résultats en plus vient de là.
- L'autorisation en lecture seule refuse `jq`, que [docs/cli.md](../cli.md) propose pour filtrer, ainsi que les boucles shell. Le CLI compte de 0 à 3 appels refusés par run, le MCP aucun. L'Agent reformule, ce qui ajoute des appels et joue probablement contre le CLI.
- La répartition au prorata des tailles est une approximation quand un appel lance plusieurs tools à la fois.
- Une vraie Session porte aussi les skills, les CLAUDE.md et les autres serveurs MCP de l'utilisateur. Avec beaucoup de skills, Claude Code raccourcit leurs descriptions, et les 130 tokens par entrée peuvent baisser.
- Les sorties du modèle (réponses, raisonnement) ne sont pas comptées dans les postes, seulement dans le contexte final et l'input cumulé.

## La base du 21 décembre

Première mesure de l'entrée MCP, avec Claude Code 2.1.348 et `claude-opus-5-5`, relevés dans `tokens-cli-mcp-base.jsonl`. Elle n'entre pas dans la comparaison. Le script lisait alors la sortie du modèle dans les messages complets, où elle est sous-estimée : les colonnes « Schémas » et « Résultats » contiennent donc une partie de cette sortie, et le contexte final est un peu trop bas.

| Tâche | Runs ok | Appels | Au départ | Schémas | Résultats | Contexte final | Input cumulé | Coût |
|---|---|---|---|---|---|---|---|---|
| loki-errors | 3/3 | 9 | 6 078 | 1 986 | 13 277 | 27 652 | 176 463 | 0.279 $ |
| mongo-recent | 3/3 | 4 | 6 080 | 6 005 | 980 | 19 560 | 68 312 | 0.152 $ |
| coolify-deploy | 3/3 | 8 | 6 076 | 710 | 5 438 | 18 424 | 118 093 | 0.169 $ |

## Reproduire

```sh
for v in mcp cli; do
    python3 -I tools/measure/tokens.py --by-entry --variant $v \
        --json docs/research/tokens-cli-entries.jsonl
done
python3 -I tools/measure/tokens.py --tasks tools/measure/tokens-tasks.json --variant mcp \
    --json docs/research/tokens-cli-mcp.jsonl
python3 -I tools/measure/tokens.py --tasks tools/measure/tokens-tasks.json --variant cli \
    --json docs/research/tokens-cli-shims.jsonl
cat docs/research/tokens-cli-{mcp,shims}.jsonl > ~/bench-tokens.jsonl
python3 -I tools/measure/tokens.py --summarize ~/bench-tokens.jsonl
```

Le script ajoute à ses fichiers `--json` : les vider avant de remesurer. Il demande `UMCP_TOKEN` dans l'environnement, un Gateway qui écoute sur `127.0.0.1:7337`, et pour la variante `cli` les shims dans le `PATH` et les skills dans `~/.claude/skills`. `--raw-dir` garde le flux brut de chaque run pour le débogage ; ces fichiers contiennent les réponses et les résultats, ils ne se commitent pas.

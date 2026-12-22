# Le Gateway interprète npx et uvx au lieu de les exécuter

Une entrée de la Config écrite `"command": "npx"` ou `"command": "uvx"` ne lance ni npx ni uv. Le Gateway lit le paquet et sa version dans les `args`, installe le paquet une fois dans son propre magasin, puis lance directement son exécutable. L'entrée garde la forme `mcpServers` : un bloc copié depuis Claude Code se colle tel quel, et une entrée de la Config se recolle dans Claude Code. Les runtimes (node avec npm, uv) sont téléchargés par le Gateway au premier besoin, aux versions fixées par sa release.

## Pourquoi

npx et uvx ne font pas `exec` : ils restent parents du serveur pendant toute sa vie.

- Le wrapper `npm exec` pèse 72 à 79 Mio de PSS par sous-arbre, soit 49 % de la baseline (mesure du 2026-11-08).
- `uv tool uvx` pèse 120 Mio de PSS devant un enfant python inactif (uv 0.11.30, mesuré le 2026-11-24).

Avec le Gateway, ce coût ne se multiplie plus par le nombre de Sessions, mais il double encore la RAM de chaque Serveur agrégé npm ou PyPI. Exécuter npx tel qu'écrit restait possible, et le critère « stable de 1 à 5 Sessions » aurait tenu. On a choisi de payer un magasin de paquets plutôt que ~75 à 120 Mio par serveur actif.

npx a aussi deux défauts propres à un daemon : `@latest` interroge le registre à chaque lancement, et le `node` trouvé dépend du `PATH`. Sous `systemd --user`, les node de nvm n'y sont pas.

## Ce que le Gateway reconnaît

- `npx` avec `-y` et `-p` (plusieurs `-p` possibles), et `uvx` avec `--from` et `--with`, ainsi que `uv tool run`.
- Une forme qu'il ne reconnaît pas (option inconnue, `-c`) se lance telle qu'écrite, wrapper compris, et lève un Problème « lancé avec wrapper ».
- `docker run` est parsé depuis la V1.4 (amendement du 2026-11-28 : un conteneur lancé tel qu'écrit tourne sous dockerd, hors de la sous-cgroup du serveur, donc `memoryMax`, `cgroup.kill` et la RAM de `/health` ne l'atteignent pas, et rien ne garantit son arrêt), mais le Gateway lance toujours docker : l'image reste chez dockerd, hors du magasin, et docker reste un prérequis du poste. Le Gateway complète la ligne de commande : `-i` et `--rm` s'ils manquent, un nom et un label propres à l'instance pour l'arrêter par `docker kill` et supprimer ses orphelins au démarrage, et `memoryMax` en `-m`. Une forme que le parseur ne lit pas se lance telle qu'écrite (`docs/spec.md`, section 8.8).
- Les autres lanceurs (`bunx`, `pnpm dlx`, `sh -c`, un chemin) se lancent tels qu'écrits.
- `"command": "node"` se lance tel qu'écrit, mais avec le node géré, téléchargé au premier besoin : sous `systemd --user`, le node de nvm n'est pas dans le `PATH`. L'entrée n'a ni Version par défaut ni ménage du magasin. C'est le cas d'un serveur lancé depuis un clone local, comme coolify en 4.3.1, qui n'est pas publiée sur npm (amendement du 2026-11-24 : la 4.1.1 publiée sur npm est en retard sur l'API de coolify, et une installation depuis git ne marche pas, car `build/` n'est pas commité et le paquet n'a pas de script `prepare`).

Un binaire dont dépend un serveur s'épingle dans l'entrée quand c'est un paquet, avec la syntaxe `-p` de npx : `-p @heroku/mcp-server@1.2.13 -p heroku@11.12.1 heroku-mcp-server`. Les exécutables de tous les paquets de l'entrée passent en tête du `PATH` du serveur.

## Versions

- `pkg@1.2.3` : l'entrée est épinglée.
- `pkg` ou `pkg@latest` : l'entrée suit la **Version par défaut** du paquet, notée dans la Config et commune à toutes les entrées qui le citent sans version. Le Gateway résout `latest` à la première installation et l'écrit dans la Config. Ensuite, elle ne change que sur une mise à jour acceptée dans l'UI, qui propose les nouvelles versions après une vérification quotidienne.
- Toute autre forme (`@^3`, `@next`) est une erreur d'entrée en V1.
- Une image docker suit la même règle, avec le digest pour version : `image@sha256:…` est épinglée, et `image` ou `image:tag` suit la Version par défaut de `image:tag`, résolue auprès du registre de l'image et écrite dans `defaultVersions.docker`. Une image construite en local, sans digest de dépôt, se lance telle qu'écrite.

## Magasin et runtimes

- Les paquets s'installent dans `$XDG_DATA_HOME/universal-mcp/packages/`, un dossier par paquet et par version, avec npm (`npm install --prefix`) ou uv (un venv par paquet). Le résultat est identique à celui de npx, scripts d'installation compris.
- Les runtimes vont dans `$XDG_DATA_HOME/universal-mcp/runtimes/`. Chaque release du Gateway fixe leur version et leur SHA-256, et les télécharge depuis nodejs.org et les releases d'uv au premier besoin. uv installe lui-même un Python géré si un paquet en demande un.
- Le `PATH` d'un serveur vaut : le `.bin` du paquet, puis le runtime géré, puis le `PATH` du Gateway. L'`env` de l'entrée peut le redéfinir.
- Une installation ou un téléchargement raté compte comme un échec au démarrage, donc comme un crash pour la supervision. Il n'y a pas de repli sur le node du poste.
- Après chaque changement de Config appliqué, le Gateway supprime les paquets et les runtimes que plus rien ne vise.

## Options écartées

| Option | Motif |
|---|---|
| Exécuter `npx` et `uvx` tels qu'écrits | ~75 Mio (npm) à ~120 Mio (uv) de plus par Serveur agrégé actif, `@latest` résolu à chaque lancement, et un `node` qui dépend du `PATH`. |
| Une forme d'entrée propre au Gateway (`"package": "…"`) | L'entrée sortirait du format `mcpServers` et ne se recollerait plus dans Claude Code. |
| Version par défaut gardée dans l'état d'exécution | La Config ne dirait plus quelle version tourne : deux sources de vérité. |
| Installer avec le binaire du Gateway en mode `bun` (`BUN_BE_BUN=1`) | Bun n'exécute pas par défaut les scripts d'installation des dépendances, donc le résultat différerait de npx. |
| node et uv embarqués dans le binaire | ~140 Mo de plus sur un binaire de 110 Mo, pour des runtimes que tous les postes n'utilisent pas. |
| node, npm et uv du poste comme prérequis | Un `pacman -Syu` changerait la version de node sous les serveurs. Un node géré unique partage aussi ses pages entre tous les serveurs en PSS. |

## Conséquences

- Une Config où l'on lit `npx` ne lance jamais npx. Le diagnostic d'un serveur passe par `/health` et le journal, pas par `ps`, qui montre `node …/packages/<paquet>@<version>/…`.
- Le Gateway sort sur le réseau : registre npm, PyPI, nodejs.org et GitHub, pour installer et pour vérifier les versions chaque jour, et le registre de chaque image docker suivie, pour résoudre son digest. Une fois les paquets installés, un lancement ne touche plus au réseau.
- Une montée de node ou d'uv passe par une release du Gateway et sa CI.

# Construire le Gateway plutôt qu'adopter ou forker un existant

Le projet part d'une règle : ne construire que pour combler un manque bloquant. Ici, le manque bloquant est le critère clé lui-même : une UI qui gère les serveurs et des credentials chiffrés au repos, jamais réaffichés en clair. Aucun des 11 gateways étudiés ne le remplit. MCPHub 1.2.2, le plus proche, ne l'atteint pas non plus avec un fork léger. **On construit donc le Gateway, UI comprise.** On reprend les idées des gateways existants, pas leur code.

## Pourquoi

- **Un fork léger de MCPHub n'atteint pas le critère clé.** Les correctifs estimés par le spike ne touchent pas aux secrets : env en liste blanche (~5 lignes), reprise après crash stdio (~10), purge des sessions (~20). Il faudrait encore :
  - chiffrer les secrets ordinaires, qui sont en clair dans `mcp_settings.json` ;
  - déplacer la clé AES, posée à côté du chiffré ;
  - supprimer leur relecture par `GET /api/servers/:name` et le formulaire de l'UI ;
  - cesser d'imposer la clé bearer utilisateur à toutes les Sessions.

  C'est un fork profond, que personne n'a estimé.
- **Le rythme de l'upstream rend ce fork intenable.** Entre 1.1.15 et 1.2.2, en une semaine, MCPHub a reçu 22 commits qui modifient 189 fichiers. Il faudrait porter ~96 k lignes, surtout au service du multi-utilisateur et d'un serveur OAuth, deux choses hors V1.
- **RAM au repos.** MCPHub pèse 156 Mio de PSS, au-dessus de l'exemple de plafond posé au départ du projet (150 Mo). Un serveur Bun + SDK MCP v2 pèse 57 Mio.
- **Le SDK v2 fournit déjà le cœur validé par le spike** : le client, le transport streamable HTTP et la révision `2026-07-28` sans état.

## Options écartées

| Option | Motif |
| --- | --- |
| agentgateway, Docker MCP Gateway, MetaMCP | Ils lancent un process ou un conteneur par Session, ce qui contredit par construction « un seul process par Serveur agrégé ». |
| mcp-proxy | Il partage le process, mais perd le trafic qui part du serveur. |
| 1MCP | Face à une Session `2026-07-28`, il ouvre un process stdio privé par requête vers un serveur legacy. En legacy, il pose un verrou par requête. Ses capabilities client sont codées en dur, et il ne chiffre rien. |
| ToolHive | Il chiffre les secrets et son UI ne les relit jamais, mais il impose un runtime de conteneurs à chaque serveur. |
| MCPHub tel quel | Quatre manques bloquants : aucune reprise après un crash stdio ; tout son env, `ADMIN_PASSWORD` compris, transmis aux serveurs ; secrets ordinaires en clair et réaffichés ; enregistrement OAuth anonyme actif par défaut. |
| Wrapper ou extension de MCPHub | La reprise après crash et l'env transmis sont dans son code, hors de portée d'un wrapper. |
| Fork de MCPHub | Voir « Pourquoi ». |

## Ce qu'on reprend : les idées, pas le code

Aucun code de MCPHub ni d'un autre gateway n'est repris. Il n'y a donc ni NOTICE ni stack héritée, et le langage se tranche à part.

**Comportements à reproduire**, observés dans le spike :

- un client partagé par Serveur agrégé, quel que soit le nombre de Sessions, appels concurrents compris ;
- un instantané persistant des tools, qui sert `tools/list` sans démarrer les serveurs ;
- le chemin `2026-07-28` sans état, que Claude Code négocie par défaut et qui survit à un redémarrage du Gateway ;
- la coupure immédiate des flux `subscriptions/listen` à l'arrêt, que Claude Code rouvre en ~1 s.

**Pièges constatés dans MCPHub**, à éviter :

- la fin d'un process stdio n'est pas détectée, car `onclose` n'est branché que pour HTTP et SSE ;
- `...process.env` est étalé vers les serveurs ;
- `$VAR` est expansé dans `args` sans échappement ;
- `/health` confond un serveur endormi et un serveur crashé ;
- un profil inconnu renvoie 200 avec 0 tool ;
- les instructions des serveurs ne sont pas relayées.

## Conséquences

- **L'UI d'administration est entièrement à écrire.** C'est le plus gros poste.
- **Le V0 arrive plus tard.** En attendant, des gains rapides sans Gateway sont faits hors de ce projet :
  - installer les serveurs en versions épinglées, sans wrapper `npm exec` ;
  - retirer le doublon `mongodb-mcp-server` 1.10 du scope user.

  La comparaison avant/après se fait contre la baseline mesurée, et non contre l'état qui suivra ces gains. Cette baseline, relevée le 2026-11-08 sur un projet de 9 sous-arbres MCP stdio par Session, est linéaire : 1 354 Mio de PSS par Session à 5 Sessions (6,6 Gio en tout), dont 48,5 % dans les wrappers `npm exec`.
- **Le langage et le runtime restent à trancher.** Le candidat mesuré est Bun avec le SDK TS v2.

## D'où viennent ces constats

Ils sortent de quatre recherches, menées avant la décision :

- **Comparatif des gateways.** Onze candidats lus, aucun ne remplit tel quel le critère clé. « Un seul process par Serveur agrégé » élimine agentgateway, Docker MCP Gateway et MetaMCP, et fragilise 1MCP. MCPHub 1.2.2 arrive en tête, 1MCP puis ToolHive suivent. Aucun candidat ne publie de RAM au repos mesurée.
- **Partage stdio.** La révision `2026-07-28` rend MCP sans état, donc un serveur stdio qui la parle peut servir N Sessions. Avec un serveur `2025-11-25`, le multiplexage casse les ids et les `progressToken`, les capabilities négociées une seule fois, `roots`, `sampling` et `elicitation`, et l'état global de `logging/setLevel` et de `resources/subscribe`. Aucun des quatre gateways lus dans leur code ne règle tout.
- **Bun comme runtime.** Bun 1.4 est viable pour le Gateway et le serveur maison avec le SDK TS v2 (voir l'ADR 0002).
- **Spike MCPHub.** MCPHub 1.2.2 tient sur le cœur : un process par Serveur agrégé pour 2 Sessions, `tools/list` servi depuis l'instantané, chemin `2026-07-28` sans état. Il casse sur la reprise après un crash stdio, l'env transmis en bloc, les secrets en clair et l'OAuth anonyme actif par défaut. Le spike plaide donc pour construire, en reprenant son modèle.

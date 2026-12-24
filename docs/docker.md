# Le Gateway en conteneur

Le `Dockerfile` construit `umcp` dans une image `oven/bun`, puis le copie dans une image `debian:bookworm-slim` qui ne garde que `ca-certificates` et le client `docker`. node et uv se téléchargent dans le conteneur, comme sur le poste.

C'est la voie des Linux sans systemd ou avec un systemd antérieur à 256 : `umcp install` demande `systemd --user` avec `systemd-creds --user`, ou launchd. Docker Desktop sur macOS n'est pas une cible supportée : la RAM et l'isolation y sont celles de la VM. L'image y tourne, mais sur un Mac on installe le binaire ([branchement.md](branchement.md)).

## L'image publiée

Chaque release GitHub publie `yourikane/umcp` sur Docker Hub, pour Linux amd64 et arm64. Docker prend la variante de la machine. L'image porte deux tags, le nom de la release (`vX.Y.Z`) et le SHA complet de son commit, et pas de `latest`. Les deux sont immuables.

Elle se tire par tag, ou par le digest qui figure dans les notes de la release :

```
docker pull yourikane/umcp:v1.7.0
docker pull yourikane/umcp@sha256:<digest>
```

Le compose lit cette référence dans `UMCP_IMAGE`, sous l'une ou l'autre forme, et refuse de démarrer sans elle. L'écrire dans un fichier `.env` à côté de `compose.yaml` évite de la redonner à chaque commande. Pour changer de version, on change la référence, puis on relance `docker compose up -d`.

Pour construire l'image depuis les sources, ajouter `compose.build.yaml`, avec un nom local :

```
UMCP_IMAGE=umcp:local docker compose -f compose.yaml -f compose.build.yaml build
```

Garder ensuite `UMCP_IMAGE=umcp:local` dans `.env`.

L'image garde les licences de ce que le binaire embarque dans `/usr/share/doc/umcp/` : `THIRD_PARTY_LICENSES.txt` pour les paquets et les polices, `LICENSE-bun.md` pour le runtime Bun.

## Démarrer

Dans un dossier vide, télécharger `compose.yaml` au tag de la version voulue, ici `v1.7.0` :

```
curl -fLO https://raw.githubusercontent.com/payouri/umcp/v1.7.0/compose.yaml
echo 'UMCP_IMAGE=yourikane/umcp:v1.7.0' > .env
openssl rand -base64 32 > master_key
docker compose pull
docker compose run --rm umcp token claude-code
docker compose up -d
```

La cinquième commande crée le premier Jeton (voir plus bas) et l'affiche. Sans lui, le Gateway refuse toutes les requêtes.

La Config est vide au départ, donc le Gateway n'expose aucun tool. Ouvrez l'UI sur <http://127.0.0.1:7337/ui/> (ou le port donné par `UMCP_PORT`), collez le Jeton affiché par `umcp token`, puis suivez [« Ajouter un premier serveur »](branchement.md#ajouter-un-premier-serveur) à partir de l'étape 3. Pour que Claude Code se connecte, posez aussi son entrée MCP (voir « Le premier Jeton »).

Le compose monte trois volumes (`/config`, `/data`, `/state`, qui sont `XDG_CONFIG_HOME`, `XDG_DATA_HOME` et `XDG_STATE_HOME`) et la clé maître en secret, lue dans `/run/secrets/master_key` par `UMCP_MASTER_KEY_FILE`. Ces volumes sont nommés par défaut. `UMCP_CONFIG_DIR`, `UMCP_DATA_DIR` et `UMCP_STATE_DIR` les remplacent par des dossiers de l'hôte, et `UMCP_MASTER_KEY_FILE` change le fichier du secret.

Le conteneur tourne sous `UMCP_UID:UMCP_GID` (1000 par défaut), qui doit pouvoir lire la clé et écrire dans les volumes.

## Joindre le Gateway

Dans le conteneur, le Gateway écoute sur `0.0.0.0` (`umcp serve --host 0.0.0.0`). Le compose publie le port sur le `127.0.0.1` de l'hôte seulement, sous le même numéro dedans et dehors (`UMCP_PORT`, 7337 par défaut) : la garde `Host`/`Origin` attend `127.0.0.1:<port>` tel que le client l'écrit. Ne pas publier le port sur une autre interface.

## Les entrées lancées par docker

Elles exigent le socket de l'hôte. Décommenter la ligne `/var/run/docker.sock` du compose, et ajouter le groupe `docker` de l'hôte à `group_add`. Monter ce socket donne au Gateway la main sur le docker de l'hôte. Sans lui, l'entrée est en échec et le Problème dit quoi monter.

Les entrées atteignent un service de l'hôte par `host.docker.internal`.

## Envoyer les logs et les traces à un Collecteur

Le réglage est celui du binaire installé, dans la Config du volume `/config` : `"settings": { "otel": { "endpoint": "<URL>" } }`. L'adresse se lit depuis le conteneur, où `127.0.0.1` est le conteneur lui-même. Un Collecteur qui tourne sur l'hôte se joint par `http://host.docker.internal:4318`. Avec le moteur Docker de Linux, il doit écouter sur une adresse que le conteneur atteint, pas seulement sur le `127.0.0.1` de l'hôte. Un Collecteur ajouté au même compose se joint par son nom de service, par exemple `http://otel-collector:4318`. Les en-têtes d'authentification (`settings.otel.headers`) s'écrivent comme pour le binaire installé, avec leurs Secrets dans le Coffre du volume `/data`. [otel.md](otel.md) donne un Collecteur d'exemple.

## Le premier Jeton

`umcp install` couvre `systemd --user` et launchd, pas le conteneur. Le premier Jeton vient de `umcp token <nom>`, lancé par `docker compose run --rm umcp token claude-code`. La commande écrit dans le Coffre du volume `/data`, avec la clé du secret `master_key`, et affiche la valeur une seule fois. Les Jetons suivants se créent dans l'UI.

La lancer avant `docker compose up` : un Gateway déjà lancé garde le Coffre qu'il a lu au démarrage et ne voit pas le nouveau Jeton avant un `docker compose restart`.

Un Coffre copié depuis un Gateway installé ne s'ouvre pas avec un `master_key` neuf : il a été chiffré par la clé scellée par `systemd-creds`, ou par celle du Keychain.

Côté Claude Code, le Jeton va dans `UMCP_TOKEN`, et l'entrée MCP se pose comme le fait `install` :

```
claude mcp add --transport http --scope user umcp http://127.0.0.1:7337/mcp \
  --header 'Authorization: Bearer ${UMCP_TOKEN}'
```

## Publier l'image

Le workflow `.github/workflows/release-image.yml` part quand une release GitHub est publiée, sur un tag `vX.Y.Z`. Il lance `bun run check` et l'e2e sur amd64 et sur arm64, construit l'image sur les deux, les réunit sous un seul manifeste et ajoute son digest aux notes de la release. Si un de ces tags existe déjà sur Docker Hub, il échoue sans rien pousser. Si seul un des deux tags a pu être posé, relancer les jobs en échec (« Re-run failed jobs ») ajoute l'autre.

Deux réglages se font à la main, avant la première release :

- sur Docker Hub, créer le repo `yourikane/umcp` et y activer « immutable tags » ;
- sur GitHub, poser les secrets de repo `DOCKERHUB_USERNAME` et `DOCKERHUB_TOKEN`, un jeton d'accès Docker Hub en lecture et écriture.

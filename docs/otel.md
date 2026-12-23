# Le Collecteur d'exemple et la table de correspondance

Le Gateway envoie ses logs et un span par appel de tool à un Collecteur, sous ses propres noms de champs ([spec](spec.md), section 13). La traduction vers les conventions d'OpenTelemetry et le nettoyage se font dans le Collecteur. [`examples/otel-collector.yaml`](../examples/otel-collector.yaml) en donne un prêt à lancer : il reçoit en OTLP/HTTP sur `127.0.0.1:4318`, renomme les attributs, retire les données sensibles les plus évidentes et relaie en OTLP/gRPC à un autre Collecteur.

## 1. Lancer le Collecteur

Depuis la racine du repo, avec l'adresse (`hôte:port`) du Collecteur qui reçoit la suite :

```sh
docker run --rm --name umcp-otel-collector \
  -p 127.0.0.1:4318:4318 \
  --add-host host.docker.internal:host-gateway \
  -v "$PWD/examples/otel-collector.yaml:/etc/otelcol-contrib/config.yaml:ro" \
  -e OTEL_LISTEN=0.0.0.0:4318 \
  -e OTEL_UPSTREAM_ENDPOINT=collector.example.internal:4317 \
  otel/opentelemetry-collector-contrib@sha256:f563e1c93442c64c14b6922c9ec92ef611b74af509987e17014e685d64f2b8d0
```

L'image est la 0.167.0 de `opentelemetry-collector-contrib`, épinglée par son digest. Dans le conteneur, le Collecteur doit écouter sur `0.0.0.0`, d'où `OTEL_LISTEN`. Le port n'est publié que sur le `127.0.0.1` de l'hôte. `--add-host` sert à un Collecteur en aval qui tourne sur l'hôte : son adresse est alors `host.docker.internal:<port>`.

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `OTEL_UPSTREAM_ENDPOINT` | aucun, obligatoire | Le Collecteur en aval, en OTLP/gRPC |
| `OTEL_UPSTREAM_INSECURE` | `false` | `true` pour un Collecteur en aval sans TLS |
| `OTEL_LISTEN` | `127.0.0.1:4318` | L'adresse d'écoute en OTLP/HTTP |
| `OTEL_ENVIRONMENT` | `dev` | La valeur de `deployment.environment.name`, ajoutée à la ressource |

## 2. Brancher le Gateway

Dans la Config, la clé est la même pour le binaire et pour l'image. Elle s'applique sans redémarrage.

```jsonc
"settings": { "otel": { "endpoint": "<URL>" } }
```

**Binaire installé** (`~/.config/universal-mcp/config.jsonc`) : `http://127.0.0.1:4318`.

**Gateway en conteneur** ([docker.md](docker.md)) : `127.0.0.1` y désigne le conteneur.

- Avec Docker Desktop, `http://host.docker.internal:4318` joint le Collecteur lancé par la commande ci-dessus.
- Avec le moteur Docker de Linux, `host.docker.internal` est l'adresse du pont `docker0`, que la publication sur `127.0.0.1` ne couvre pas. Ajoutez à la commande `-p <adresse du pont>:4318:4318`. L'adresse est donnée par `docker network inspect bridge -f '{{(index .IPAM.Config 0).Gateway}}'`, en général `172.17.0.1`.
- Un Collecteur ajouté au même compose se joint par son nom de service, par exemple `http://otel-collector:4318`, avec `OTEL_LISTEN=0.0.0.0:4318`.

## 3. La table de correspondance

Les conventions suivies sont celles de MCP, dans [semantic-conventions-genai v0.1.0](https://github.com/open-telemetry/semantic-conventions-genai/blob/v0.1.0/docs/gen-ai/mcp.md), qui s'appuie sur [semantic-conventions v1.45.0](https://github.com/open-telemetry/semantic-conventions/tree/v1.45.0) (`error.type`, `jsonrpc.request.id`, `log.iostream`, `deployment.environment.name`). Les attributs de MCP et de gen_ai y sont au statut « Development » : ils peuvent changer de nom. Un champ sans convention devient `umcp.*`.

Les champs de la ligne `tool.call` et du span :

| Champ du Gateway | Après le Collecteur | Donnée sensible ? |
| --- | --- | --- |
| `ts` | La date de l'enregistrement. L'attribut est retiré. | Non |
| `level` | `SeverityNumber` et `SeverityText`. L'attribut est retiré. | Non |
| `event` | `EventName`, et le corps de l'enregistrement. L'attribut est retiré. | Non pour les événements du Gateway. Une ligne JSON de stderr choisit le sien. |
| `requestId` | `jsonrpc.request.id` | Peu : la Session choisit cet id, en général un compteur |
| `token` | `umcp.token` | Possible : c'est le nom du Jeton, jamais sa valeur, et un nom peut désigner une personne ou une machine. Un `token` écrit par un serveur dans une ligne JSON de stderr est supprimé, car il peut contenir une vraie valeur. |
| `session` | `mcp.session.id` | Possible : il relie entre eux les appels d'une même Session. Souvent absent. |
| `profile` | `umcp.profile` | Peu : un nom écrit dans la Config |
| `tool` | `gen_ai.tool.name` | Peu : un Nom exposé. Pour un tool inconnu, c'est le texte envoyé par la Session. |
| `server` | `umcp.server` | Peu : un nom écrit dans la Config |
| `durationMs` | `umcp.duration_ms`. Le span porte aussi la durée par ses dates. | Non |
| `outcome` | `umcp.outcome`, plus `error.type` en cas d'échec | Non |
| `errorCode` | `umcp.error_code`, repris dans `error.type` pour `gateway_error` et `protocol_error` | Non : un code court |
| `argsBytes` | `umcp.args_bytes` | Non : une taille |
| `resultBytes` | `umcp.result_bytes` | Non : une taille |
| `traceId`, `spanId` | Les champs de trace de l'enregistrement. Les attributs sont retirés. | Non |

`error.type` vaut `tool_error` quand le tool répond par une erreur, comme le demande la convention MCP, et le code du tool reste dans `umcp.error_code`. Le Collecteur ajoute aussi `mcp.method.name=tools/call` et `gen_ai.operation.name=execute_tool` aux spans et aux lignes `tool.call`, `tool.call.start` et `tool.call.result`. Le nom du span, `tools/call <Nom exposé>`, suit déjà la convention. `rpc.status_code` manque : le Gateway ne note pas le code JSON-RPC.

Le stderr et les payloads :

| Champ du Gateway | Où | Après le Collecteur | Donnée sensible ? |
| --- | --- | --- | --- |
| `source` | `server.stderr` et lignes JSON de stderr | `log.iostream=stderr` | Non |
| `message` | `server.stderr`, `server.message` et plusieurs lignes d'erreur | Même nom, les motifs courants masqués | **Oui** : texte libre écrit par un serveur ou par une erreur |
| `stderrTail` | `server.failed` | Retiré | **Oui** : les dernières lignes de stderr |
| `args` | `tool.call.start`, avec `--log-payloads` | Retiré | **Oui** : les arguments de l'appel |
| `result` | `tool.call.result`, avec `--log-payloads` | Retiré | **Oui** : la réponse du tool |

Les autres champs des autres événements passent sous leur nom, et la ressource garde `host.name`, le nom de la machine. `profile`, `server`, `tool` et `source` sont renommés sur toutes les lignes, `token` sur toutes sauf celles de stderr.

## 4. Ce que le Collecteur filtre

Le Gateway ne masque que les valeurs du Coffre et celles des en-têtes du Collecteur écrites en clair dans la Config sous un nom qui ressemble à un secret. Un mot de passe écrit par un serveur sur stderr, ou un payload de `--log-payloads` qui contient des données de clients, part tel quel vers le Collecteur. Le processor `transform/sensitive` de l'exemple :

- supprime `args` et `result`. Pour les garder, renommez-les en `gen_ai.tool.call.arguments` et `gen_ai.tool.call.result`, les attributs de la convention ;
- supprime `stderrTail` ;
- masque dans `message` les en-têtes `Bearer` et `Basic`, les valeurs qui suivent `password=`, `token=`, `secret=` ou `api_key=`, les identifiants placés dans une URL et les adresses e-mail.

Ces motifs laissent passer tout ce qu'ils ne reconnaissent pas, et ne regardent pas les autres champs, dont ceux qu'un serveur ajoute à une ligne JSON de stderr. Pour ne rien laisser sortir du stderr, ajoutez `filter/stderr`, déjà défini dans le fichier, au pipeline des logs :

```yaml
processors: [resource/tags, transform/conventions, filter/stderr, transform/sensitive]
```

Les lignes `server.message`, les notifications de log MCP d'un serveur, restent : `filter/stderr` ne retire que ce qui vient de stderr.

## 5. Vérifier

Pour voir ce qui sort, ajoutez à la config l'exporter `debug` (`debug: { verbosity: detailed }`) et mettez-le dans les `exporters` des deux pipelines, puis lisez `docker logs umcp-otel-collector` après un appel de tool. Le span d'un appel à un serveur `echo`, relevé ainsi :

```
Name           : tools/call echo_echo
Kind           : Server
Attributes:
     -> jsonrpc.request.id: Str(0)
     -> umcp.token: Str(dev)
     -> umcp.profile: Str(all)
     -> gen_ai.tool.name: Str(echo_echo)
     -> umcp.args_bytes: Int(30)
     -> umcp.duration_ms: Int(81)
     -> umcp.server: Str(echo)
     -> umcp.outcome: Str(ok)
     -> umcp.result_bytes: Int(58)
     -> mcp.method.name: Str(tools/call)
     -> gen_ai.operation.name: Str(execute_tool)
```

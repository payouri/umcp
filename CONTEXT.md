# Gateway MCP universel

Un daemon local qui lance une seule fois les serveurs MCP partageables et les expose à toutes les sessions Claude Code sur un endpoint HTTP unique, pour qu'une session de plus ne relance aucun process MCP.

## Language

**Gateway**:
Le daemon unique, local, qui agrège les serveurs MCP et les expose en streamable HTTP.
_Avoid_: proxy, hub, broker

**Session**:
Une instance de client MCP (typiquement Claude Code) connectée au Gateway.
_Avoid_: client, instance

**Serveur agrégé**:
Une entrée de config du Gateway : un serveur MCP, tiers ou maison, lancé et routé par le Gateway, partagé par toutes les Sessions. Deux entrées du même paquet (`mongo` en lecture et `mongo-write` en écriture, tous deux `mongodb-mcp-server`) sont deux Serveurs agrégés distincts.
_Avoid_: backend, upstream, downstream

**Serveur maison**:
Le serveur MCP écrit dans ce repo, qui expose les APIs internes à raison d'un Module par API. Chaque Module y tourne comme un Serveur agrégé distinct.
_Avoid_: serveur d'APIs internes, internal-apis

**Module**:
La partie du Serveur maison qui enveloppe une API interne. Il tourne comme un Serveur agrégé à part, dont l'entrée porte son nom ; ses tools portent le préfixe `<api>_` et sa config vient des variables `<API>_*`.
_Avoid_: plugin, adapter, connecteur

**API interne**:
Une API HTTP de l'opérateur qui n'a pas de serveur MCP propre (par exemple l'API que consulte le Module fs).
_Avoid_: API maison

**Serveur partageable**:
Un serveur MCP dont une seule instance peut servir N Sessions sans fuite d'état entre elles ; seul un Serveur partageable peut devenir un Serveur agrégé.
_Avoid_: stateless server

**Profil**:
Un ensemble nommé de Serveurs agrégés, dont une Session choisit de voir les tools.
_Avoid_: tag, groupe

**Masque**:
La liste de Noms exposés qu'un Profil cache. Un tool masqué disparaît du `tools/list` du Profil et un appel à ce tool est refusé comme celui d'un tool inconnu. Le Profil `all` ignore les masques.
_Avoid_: filtre, blocklist, deny

**Sélection**:
Pour un serveur membre d'un Profil, la liste des seuls Noms exposés que le Profil en garde. Les autres tools du serveur, ceux qu'il ajoutera plus tard compris, restent hors du `tools/list` du Profil, et un appel à l'un d'eux est refusé comme celui d'un tool inconnu. C'est l'inverse du Masque. Un serveur en Sélection ignore ses lignes de Masque, et le Profil `all` ignore les Sélections.
_Avoid_: allowlist, filtre

**Profil par défaut**:
Le Profil que voit une Session qui n'en choisit aucun. Tant qu'il n'est pas défini, ou qu'il est désactivé, cette Session voit tous les tools du Gateway.
_Avoid_: profil implicite

**Profil `all`**:
Le Profil réservé qui expose toujours tous les tools du Gateway, quel que soit le Profil par défaut.
_Avoid_: profil tout, `*`

**Serveur par session**:
Un serveur MCP qui porte un état propre à une Session ou à son projet (navigateur, dossier de lancement) et reste lancé en stdio par chaque Session, hors du Gateway.
_Avoid_: stateful server

**Gateway au repos**:
L'état du Gateway quand aucune Session n'y est connectée et qu'aucun Serveur agrégé ne tourne, Serveur maison compris. C'est l'état dans lequel se vérifie son plafond de RAM.
_Avoid_: Gateway inactif, idle (l'inactivité désigne celle d'un Serveur agrégé, qui déclenche son arrêt)

**Instantané**:
La liste des tools et des instructions d'un Serveur agrégé, que le Gateway garde pour répondre aux Sessions sans le lancer.
_Avoid_: cache, snapshot

**Nom exposé**:
Le nom sous lequel une Session voit un tool : `<entrée>_<tool>`, que le Gateway construit à partir du nom de l'entrée et du nom d'origine. Le Gateway route par une table qui relie chaque Nom exposé à son entrée et à son nom d'origine, sans jamais découper le nom.
_Avoid_: nom namespacé, nom préfixé

**Découverte**:
Le lancement d'un Serveur agrégé dans le seul but de remplir ou de rafraîchir son Instantané.
_Avoid_: sonde, probe, préchauffage (le préchauffage lance tous les Serveurs agrégés pour une mesure)

**En échec**:
L'état d'un Serveur agrégé que le Gateway a cessé de relancer après des crashs répétés, ou qu'il n'a pas relancé du tout parce que le lancement ne peut pas réussir de lui-même (le socket Docker n'est pas monté), et qui attend une action humaine.
_Avoid_: mort, down, crashé (un serveur crashé sera relancé au prochain appel)

**Problème**:
Une anomalie de la Config ou d'un Serveur agrégé, déduite de l'état courant, qui dure tant que sa cause existe et disparaît avec elle.
_Avoid_: incident, alerte (l'alerte est le simple fait de signaler)

**Erreur d'exécution**:
Une erreur qu'un Serveur agrégé signale pendant qu'il tourne : un événement daté, qui ne décrit pas un état durable.
_Avoid_: incident, Problème

**Config**:
Le fichier unique, en JSONC, qui déclare les Serveurs agrégés, les Profils, le Profil par défaut, les Versions par défaut et les réglages rechargés à chaud. Il fait foi pour tout, sauf pour les valeurs des Secrets, qu'il se contente de nommer, et pour les réglages de démarrage (le port), passés en drapeaux au binaire.
_Avoid_: settings, réglages de l'UI (`settings` n'est qu'une clé de la Config)

**Version par défaut**:
La version d'un paquet que lancent toutes les entrées de la Config qui le citent sans version. Pour une image docker, la version est le digest de son `image:tag`, que le Gateway note dans la Config à la première résolution. Elle est notée dans la Config et ne change que sur une mise à jour acceptée. Une entrée qui précise sa version est épinglée et ne la suit pas : pour une image, c'est une entrée écrite `image@sha256:…`.
_Avoid_: version globale, latest (latest n'est que la source de la première résolution)

**Coffre**:
Le stockage chiffré où le Gateway garde les valeurs des Secrets et les empreintes des Jetons. C'est lui qui fait foi pour ces valeurs.
_Avoid_: vault, trousseau, keyring (le trousseau est celui de l'OS)

**Secret**:
Une valeur nommée du Coffre, que la Config référence par son nom et que personne ne relit jamais en clair.
_Avoid_: credential, mot de passe

**Agent**:
Une famille de clients MCP (Claude Code, Codex, un script CI) qui partagent un même Jeton. Un Agent ouvre autant de Sessions qu'il veut.
_Avoid_: client, utilisateur

**Jeton**:
Un bearer token nommé, que le Gateway émet pour un Agent. Il authentifie les Sessions de cet Agent et identifie l'auteur de chaque requête, sans donner aucun droit supplémentaire.
_Avoid_: token, clé API

**Collecteur**:
Le programme, extérieur au Gateway, qui reçoit ses logs et ses traces en OTLP, les transforme et les transmet à un backend comme Grafana. Le Gateway ne le lance pas et tourne sans lui.
_Avoid_: agent (un Agent est une famille de clients MCP), exportateur (c'est la partie du Gateway qui envoie)

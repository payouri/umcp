# Coffre maison chiffré, clé maître scellée par systemd-creds

Les valeurs des Secrets vivent dans un **Coffre géré par le Gateway** : le fichier `$XDG_DATA_HOME/universal-mcp/secrets.json`, en mode `0600`. Les noms y sont en clair ; les valeurs sont chiffrées en AES-256-GCM avec WebCrypto, chacune avec un IV aléatoire, et le nom du Secret sert de données associées. Une **clé maître unique** déchiffre le Coffre. En V1 sous Linux, elle est **scellée par `systemd-creds --user`** (TPM2) et chargée par `LoadCredentialEncrypted=`. Le trousseau de l'OS (KWallet, via libsecret) n'est pas utilisé en V1, même s'il est présent et déverrouillé à la connexion.

## Ce qu'on protège

On protège contre la lecture du disque (sauvegardes, copie du dossier, dotfile commité par erreur), contre l'affichage à l'écran et contre les logs. On ne protège pas contre un process qui tourne sous le même utilisateur : il lit de toute façon l'env de chaque Serveur agrégé dans `/proc/<pid>/environ`. L'absence de contrôle d'accès par application dans le Secret Service ne départage donc rien.

## Pourquoi systemd-creds plutôt que le trousseau

- **Indépendant de la session.** Le trousseau n'est lisible qu'après le déverrouillage de KWallet par PAM, à l'ouverture de session. Un Gateway démarré au vrai boot (`Linger=yes`) resterait sans Secrets jusque-là, ou ferait apparaître une demande de déverrouillage. `systemd-creds` ne dépend pas de la session et n'affiche jamais de demande.
- **Lié à la machine.** Une copie du fichier chiffré est illisible sur une autre machine (TPM2).
- **Une seule lecture de clé**, au démarrage. Ensuite, on lit, écrit et liste les Secrets sans passer par le trousseau. `Bun.secrets` ne sait pas lister ses entrées : sans index tenu à part, impossible de repérer un Secret orphelin.
- **Rien à installer en CI** : les tests utilisent un fournisseur de clé par fichier, sans Secret Service.

## Fournisseur de clé

La clé maître vient d'un fournisseur placé dans la couche d'adaptation de l'ADR 0002 :

| Contexte | Fournisseur |
|---|---|
| V1, service `systemd --user` | `$CREDENTIALS_DIRECTORY`, rempli par `LoadCredentialEncrypted=` depuis `~/.config/credstore.encrypted/` |
| Dev (`bun` sur les sources) et tests | fichier de clé local |
| V1.1, launchd | Keychain via `Bun.secrets` |
| V1.1, Docker | secret monté dans le conteneur |

## Options écartées

| Option | Motif |
|---|---|
| Clé maître dans KWallet (libsecret) | Elle dépend du déverrouillage à la connexion et peut faire apparaître une demande (voir plus haut). |
| Chaque Secret comme entrée du trousseau | `Bun.secrets` ne sait pas lister, même dépendance au déverrouillage, et il faudrait un Secret Service en CI. |
| Fichier chiffré avec age | Une dépendance de plus pour le même résultat. |
| SQLite chiffré | `bun:sqlite` ignore `PRAGMA key` en silence, et le binaire unique exclut les addons N-API (ADR 0002). |
| Chaque Secret comme credential systemd | L'UI ne pourrait ajouter un Secret qu'en réécrivant un credential et en redémarrant le service. |

## Conséquences

- **Perte de la clé** (TPM réinitialisé, carte mère changée) : il faut ressaisir ou restaurer tous les Secrets.
- **Sauvegarde**, le filet contre cette perte : l'UI produit un export `.age` protégé par phrase de passe, avec `age-encryption`, l'implémentation JS officielle d'age, embarquée par `--compile`. L'export se relit avec `age -d`, même sans le Gateway. Aucune valeur n'est affichée à l'écran.
- **Installation** : une commande génère la clé maître et la scelle avec `systemd-creds --user encrypt`. L'unit la déclare dans `LoadCredentialEncrypted=`.
- **Jetons** : le Coffre garde aussi les empreintes SHA-256 des Jetons, jamais leur valeur.
- **Garde-fou** : un test d'intégration enregistre des Secrets témoins, puis vérifie qu'aucune de leurs valeurs n'apparaît dans la Config, le Coffre, le dossier d'état, le journal, `/health` ou les réponses de l'API.
- **ADR 0002** : `Bun.secrets` ne sert plus en V1. Il reste dans la couche d'adaptation pour la V1.1 sous macOS.
- **À vérifier au V0** : le chargement par `LoadCredentialEncrypted=`, dans une unit `--user`, d'un credential `--user` scellé par TPM2, sous systemd 261. Les pages `systemd-creds(1)` et `systemd.exec(5)` le documentent, mais aucun essai n'a été fait.

Sources :

- la discussion sur la source de vérité de la config, qui a fixé le Coffre et écarté KWallet : il dépend du déverrouillage par PAM à la connexion, ce qui exclut un vrai démarrage au boot, il peut faire apparaître une demande de déverrouillage, `Bun.secrets` ne sait pas lister ses entrées, et il faudrait un Secret Service en CI. Elle a aussi fixé la sauvegarde : un export `.age` par phrase de passe, relisible avec `age -d` même si le Gateway est cassé ;
- la recherche sur Bun comme runtime : `bun:sqlite` ne sait pas chiffrer, `PRAGMA key` y est ignoré en silence, d'où un chiffrement applicatif ;
- `systemd-creds(1)` (`--user`) et `systemd.exec(5)` (`LoadCredentialEncrypted=`, credstore du manager utilisateur).

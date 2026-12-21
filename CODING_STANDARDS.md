<!--
Date de l'audit : 2026-11-25
Les valeurs viennent de la config commitée (.oxfmtrc.json, biome.json, tools/lint/no-mock-module.grit, .oxlintrc.json, tools/check-lint-directives.ts, tsconfig.base.json, bunfig.toml), qui fait foi. Ce fichier n'en recopie aucune.
-->

# Standards de code

Ce fichier ne garde que les règles qu'aucun outil ne tranche. Ce qu'oxfmt, Biome, oxlint, `tsrs` et les tests vérifient déjà n'y figure que par son id.

Sources : `docs/spec.md` (sections citées ci-dessous) et `docs/adr/`.

Chaque règle donne sa raison et un marqueur :

- `[review]` : seule la revue fait tenir la règle.
- `[lint: <id>]` : un outil couvre la règle, sous l'id de la config commitée.

## 1. Portée

- Règle : ne changer que ce que l'issue demande. Pas de refactor du code voisin, pas d'option ni de paramètre pour un besoin que le spec n'a pas.
- Raison : le périmètre est celui du spec (§1.2 et §1.3). Une option ou un refactor sans demande transforme le diff en travail que la revue doit trier.
- Marqueur : `[review]`

## 2. Composition

- Règle : `cli` est la seule racine de composition. `createGateway` reçoit ses dépendances, aucun module n'a d'effet de bord à l'import, et `gateway` ne connaît que le type `Platform`.
- Raison : §3.5. Les tests injectent le faux par la couche `platform`, et importer un module ne doit rien lancer.
- Marqueur : `[review]`

## 3. Données qui traversent un fichier ou le réseau

- Règle : tout ce qui vient d'un fichier ou du réseau a un schéma zod dans `@umcp/contracts`, parsé à l'entrée. Pas de cast `as` sur une donnée externe.
- Raison : §3.5 et §12.1. Une donnée non parsée circule avec un type qui ment jusqu'à l'endroit où elle casse.
- Marqueur : `[review]`. Le lint `typescript/no-unsafe-*` de `.oxlintrc.json` attrape un `any` resté non parsé, mais un cast `as` le fait taire : l'interdiction du cast reste donc à la revue.

## 4. Modules

- Règle : le schéma d'un Module ne déclare que les champs qu'il lit, en parsing tolérant. Un seul helper HTTP, sans retry. Les seuls codes communs sont ceux du §12.3.
- Raison : §12.1 et §12.2. Un champ ajouté en amont ne doit rien casser, et chaque code de plus rend le classement du Gateway moins sûr.
- Marqueur : `[review]`

## 5. Journal

- Règle : le logger est la seule sortie. Le niveau suit la règle de classement du §13. Un payload n'est journalisé que par sa taille, et aucune valeur du Coffre n'apparaît dans un journal.
- Raison : §13 et §10.5. Une sortie hors du logger échappe au masquage, et un niveau faux trompe qui lit les journaux.
- Marqueur : `[review]`, `[lint: noConsole]`

## 6. Tests

- Règle : les tests passent par l'interface publique. Les unitaires sont à côté du code, l'intégration dans `packages/<p>/test/`. Un correctif de bug commence par un test qui échoue. Les faux passent par `Platform`.
- Raison : §3.6. `bun test` tourne dans un seul process : un faux posé par `mock.module` fuit dans les autres fichiers.
- Marqueur : `[review]`, `[lint: no-mock-module]`

## 7. Noms

- Règle : le code est en anglais, avec les noms de la table du §3.4. Dans la prose (commentaires, docs, messages), on prend le terme de `CONTEXT.md` et on n'emploie aucun synonyme que sa colonne Avoid écarte.
- Raison : §3.4. Un même concept sous deux noms se retrouve mal dans le code et dans la documentation.
- Marqueur : `[review]`

## 8. Dépendances

- Règle : une nouvelle dépendance entre au catalog, en version exacte, et n'est ajoutée qu'une fois publiée depuis assez longtemps pour que le délai de `bunfig.toml` soit passé. Pas d'addon N-API.
- Raison : §4.2 et §4.5. ADR 0002 : sous `--compile`, un addon garde le chemin de la machine de build.
- Marqueur : `[review]`, `[test: tools/check-workspace.test.ts]` pour la seule règle « dépendances des paquets en `catalog:` ou `workspace:*` ». La version exacte du catalog, le délai de publication et l'absence d'addon ne sont pas vérifiés par ce test.

## 9. Commentaires

- Règle : un commentaire ne dit ni ce que fait le code ni comment il le fait. Le code doit se lire seul, par ses noms et sa découpe. Un commentaire n'est permis que pour dire pourquoi, quand la raison ne se voit pas dans le code : une contrainte extérieure, un comportement de Bun, un choix tranché par un ADR.
- Exception : la JSDoc (`/** … */`) n'est pas concernée. Elle peut nourrir la documentation OpenAPI et décrit le contrat d'une interface, ce que les types ne disent pas toujours.
- Raison : un commentaire qui paraphrase le code n'est vérifié par rien et finit par le contredire. Un code qui a besoin d'être expliqué demande un meilleur nom ou une autre découpe.
- Marqueur : `[review]`

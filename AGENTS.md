<!--
Date de l'audit : 2026-11-25
À relire quand une commande du repo, une couche de test ou un chemin de la section « Où vont les choses » change.
-->

# universal-mcp

Gateway MCP local : un seul process lance les serveurs MCP partageables et les expose en HTTP à toutes les Sessions Claude Code. Le vocabulaire est dans `CONTEXT.md`, l'architecture dans `docs/spec.md`, les décisions dans `docs/adr/`, et les règles que les outils ne tranchent pas dans `CODING_STANDARDS.md`.

## Limites

**Toujours**

- Lancer la porte de fin (section « Avant de dire fini ») avant de dire qu'une tâche est finie.
- Garder le diff au périmètre de l'issue (`CODING_STANDARDS.md`, section 1).
- Pour toute tâche qui change le rendu de `packages/ui` (mise en page, composants, styles, textes affichés), passer par le skill `impeccable` en mode `craft` (`/impeccable craft`). Sans ce skill, lire au moins `packages/ui/PRODUCT.md` et `packages/ui/DESIGN.md` avant d'écrire la première ligne.

**Demander d'abord**

- Ajouter une dépendance. Elle entre au catalog, en version exacte.
- Modifier `.github/workflows/`, `.oxfmtrc.json`, `.oxlintrc.json`, `bunfig.toml`, ou un ADR de `docs/adr/`.
- Modifier ce qui fait tenir le lint et la porte : `tools/lint/`, `tools/check-lint-directives.ts`, `tools/check-workspace.ts`, et les scripts `lint`, `check` et `test:unit` de `package.json`.
- Modifier les hooks Claude Code : `.claude/settings.json` et `tools/claude-hook.*`.

**Jamais**

- Ajouter une exception de lint pour faire passer un fichier. La revue la refuse, et les messages d'erreur de `.oxlintrc.json` le disent.
- Écrire `mock.module` dans un test. Le lint échoue (`tools/lint/no-mock-module.ts`, branché dans `.oxlintrc.json`). `bun test` tourne dans un seul process : un faux posé par `mock.module` fuit dans les fichiers suivants.
- Pousser sur `main`. Aucun outil local ne l'empêche. La CI tourne sur le push, donc après coup, et le travail sort de la revue.

## Commandes

Bun doit être la 1.5.0, celle de `~/.bun/bin`, que `/usr/local/bin/bun` et `/usr/local/bin/bunx` désignent (voir les pièges). Dans un worktree neuf, lancer `bun install` avant le reste.

Du plus étroit au plus large :

1. Un fichier de test : `sh tools/test-home.sh bun test packages/gateway/src/paths.test.ts`. Le retour est immédiat pendant qu'on écrit le test. Les preloads de version et de `HOME` s'appliquent aussi.
2. Les tests touchés par le diff : `bun run --filter '*' test:unit --changed`. Bun n'a pas le `--findRelatedTests` de Jest, son équivalent est `--changed` : il lance les fichiers de test qui importent, même de loin, un fichier modifié dans l'arbre de travail. Une fois le travail commité, `--changed=main` compare à `main`. Les fichiers de `tools/` se lancent à part : `sh tools/test-home.sh bun test --changed ./tools`.
3. Un paquet : `bun run --filter @umcp/contracts test:unit`. Il lance les tests d'un seul paquet, avec son preload. Il attrape les erreurs de résolution d'imports sans attendre la suite complète.
4. Lint : `bun run lint`. oxfmt pour le format, puis oxlint, qui porte toutes les règles, typées comprises, et celles de Bun confiné.
5. Typecheck : `bun run typecheck`. C'est le seul garde-fou des types (voir les pièges).
6. Build : `bun run build`. Il produit `dist/umcp` par `tools/build.ts`. Il ne vérifie pas les types.

Pendant le dev, boucler sur les étapes 1 et 2. `bun run check` relance tout le lint, le typecheck et tous les tests unitaires : il sert à la fin de la tâche (section « Avant de dire fini »), pas après chaque modification.

Pendant un rebase, chaque commit rejoué se teste contre son parent, et le rebase s'arrête sur le premier commit rouge :

```
git rebase --exec "env -u GIT_DIR bun run --filter '*' test:unit --changed=HEAD~1" main
```

Garder le `env -u GIT_DIR`. `git rebase --exec` pose `GIT_DIR`, et sous cette variable `--changed`, lancé depuis le dossier d'un paquet, ne retrouve plus le diff et lance tous les tests. Sur un conflit, une fois les fichiers résolus et ajoutés, `--changed` sans argument teste le commit en cours avant `git rebase --continue`.

Deux limites de `--changed` :

- Il ne suit pas les imports d'un paquet à l'autre. Modifier `packages/contracts/src/index.ts` relance les tests de `contracts`, aucun de ceux de `gateway` ou `ui` qui l'importent. Après un changement dans un paquet que d'autres importent (`contracts`, `platform`), lancer aussi en entier les paquets qui en dépendent (étape 3).
- Il passe par le script `test:unit` de chaque paquet, jamais par un `bun test --changed` lancé à la racine. Le preload `./test/setup.ts` de `ui`, qui pose le DOM, n'est déclaré que dans ce script : sans lui, les tests de composants échouent tous.

Les couches de test complètes sont `bun run test:unit`, `bun run test:integration` et `bun run test:e2e`. L'e2e reconstruit le binaire avant de tourner.

Pour voir le Gateway tourner : `bun run dev` (port 7338, `--port <n>` pour un autre). Il compile `.dev/umcp` (`dist/umcp` ne bouge pas), le lance avec ses dossiers XDG dans `.dev/`, et le reconstruit puis le relance quand une source de `packages/*/src`, `packages/ui/index.html` ou `packages/ui/styles.css` change. Le premier lancement pose une Config vide et un Jeton de dev dans `.dev/token` ; supprimer `.dev/` pour repartir de zéro. Le port 7337 reste libre pour un Gateway installé.

## Pièges

- **Le Bun d'un paquet de distribution retarde.** Un paquet `bun` de distribution (pacman, par exemple) peut rester en 1.4.5 quand l'épingle passe en 1.5.0, et le preload `tools/check-bun-version.ts` échoue dès que la version du process diffère de celle de `packageManager`. Bun s'installe donc par le script officiel dans `~/.bun/bin`, sans le paquet, et `/usr/local/bin/bun` et `/usr/local/bin/bunx` pointent dessus : les shells non interactifs, qui n'ont pas `~/.bun/bin` dans leur PATH, le trouvent aussi. Après un `bun upgrade`, les liens suivent seuls.
- **`bun test` et `bun build --compile` ne vérifient pas les types.** Un fichier contenant `const x: number = 'a'` passe `bun test`. Seul `bun run typecheck` le refuse.
- **Sous Bun, `child.stdin` ne lève jamais `EPIPE`.** Un enfant qui s'arrête se détecte par sa promesse `exited` (`docs/spec.md`, section 9.2). Ne pas écrire de gestion d'`EPIPE` : elle ne se déclenchera pas.
- **Un `bun test` lancé sans `tools/test-home.sh` échoue.** Le preload `tools/check-test-home.ts` refuse de tourner sous le vrai `HOME` : un Gateway démarré par un test sans `XDG_DATA_HOME` balaierait les paquets du Gateway installé. Bun lit `HOME` une seule fois, au démarrage, donc seul un `HOME` posé avant `bun` l'isole. C'est ce que fait le script, et tous les scripts `test:*` passent par lui.
- **`bun test` lance tous les fichiers dans un seul process.** Un état global ou un module remplacé dans un test reste en place pour les suivants. Les faux passent par l'interface `Platform` (`docs/spec.md`, section 3.6).
- **Avec le linker isolé, une dépendance absente du `package.json` du paquet ne se résout pas.** Un `import { z } from 'zod'` dans `packages/platform` échoue tant que ce paquet ne déclare pas `zod`, même si un autre paquet l'installe. Ajouter la dépendance au paquet qui l'importe.

## Où vont les choses

Classé par tâche ; le détail des dossiers est dans `docs/spec.md`, section 3.3.

- **Nouveau tool d'un Module** : un fichier par tool dans `packages/modules/src/<module>/tools/`. Les schémas de réponse sont dans `<module>/schemas.ts`, en ne déclarant que les champs lus. Le Module se déclare dans `packages/modules/src/registry.ts`. Le Module `fs` est le pilote (`docs/spec.md`, section 12).
- **Nouvelle route d'admin** : la route et son schéma d'abord, dans `packages/contracts/src/api/<domaine>.ts`, exportés par `packages/contracts/src/index.ts`. Puis l'implémentation dans `packages/gateway/src/api/`, par `app.openapi(route, handler)`. L'UI et `e2e` appellent la route par le client typé de `contracts`.
- **Nouveau texte de l'UI** : l'UI existe en français et en anglais. La phrase va dans le fichier de son domaine, `packages/ui/src/i18n/fr/<domaine>` puis `packages/ui/src/i18n/en/<domaine>`, et le composant la lit par `useTexts()`. Une fonction pure reçoit le catalogue en argument. Écrite dans un composant, elle fait échouer le lint (`tools/lint/no-raw-text.ts`, `docs/spec.md`, section 11.7). Une commande, une clé ou un chemin à afficher se met dans `<code>`.
- **Nouvel appel à Bun** (serve, spawn, systemd-creds, fichiers) : une méthode de l'interface `Platform` dans `packages/platform/src/platform.ts`, son implémentation dans `packages/platform/src/bun/`, et son faux dans `packages/platform/src/fake/`. Hors de `platform`, oxlint refuse `Bun` et les imports `bun:*`, sauf `bun:test` dans les tests.
- **Nouveau test d'intégration** : `packages/<paquet>/test/integration/` pour `gateway`, avec des `XDG_*` temporaires. Le binaire se teste dans `packages/e2e`. Un test unitaire reste à côté du code, en `foo.test.ts`.

## Agent skills

### Issue tracker

GitHub Issues on payouri/umcp, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical defaults, plus `epic` for parent issues. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `CONTEXT.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.

### Standards de code

`CODING_STANDARDS.md` liste les règles qu'oxfmt, oxlint, `tsrs` et les tests ne tranchent pas. Lire sa section concernée avant d'écrire un module, un test ou un journal.

## Avant de dire fini

```
bun run check
```

Le script `check` de `package.json` lance `lint`, `typecheck` puis `test:unit`. C'est aussi lui que le hook d'arrêt de `.claude/settings.json` exécute : une étape ajoutée à la porte va dans ce script. Le hook ne bloque qu'une fois par tour : après une correction faite sur son retour, il laisse s'arrêter sans relancer la porte. Relancer `bun run check` soi-même avant de dire fini.

Puis la couche que le changement touche :

- `bun run test:integration` pour un changement dans `gateway` ou dans un test d'intégration.
- `bun run test:e2e` pour un changement dans `cli`, `ui`, `tools/build.ts` ou le comportement du binaire.

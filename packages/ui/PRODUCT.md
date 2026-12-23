# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Pour l'instant, un seul utilisateur : l'opérateur, développeur, sur sa machine de dev. Il ouvre l'UI d'administration le temps d'une tâche précise (ajouter un serveur MCP, poser un Secret, émettre un Jeton, comprendre pourquoi un serveur est En échec), puis la referme. Plusieurs Sessions Claude Code tournent en même temps à côté.

À partir de la V1.6 (repo public), d'autres développeurs qui utilisent Claude Code installent le Gateway sur leur propre machine. Ils n'auront pas lu la spec : l'UI doit se comprendre sans elle, avec le vocabulaire de `CONTEXT.md` expliqué là où il apparaît.

## Product Purpose

Le Gateway est un daemon local unique qui lance chaque serveur MCP partageable une seule fois et l'expose en streamable HTTP à toutes les Sessions. Le but est qu'ouvrir une Session de plus ne lance plus aucun process MCP, et que la RAM reste stable quel que soit le nombre de Sessions.

L'UI d'administration sert à gérer le Gateway sans éditer de fichier : ajouter, activer, relancer ou retirer un Serveur agrégé, gérer les Profils, les Secrets du Coffre, les Jetons des Agents, les mises à jour de paquets et les sauvegardes. Elle réussit quand on y règle un problème en quelques clics, sans aller lire les logs ni la Config.

## Positioning

Un seul binaire local, sans dépendance externe, qui écoute sur `127.0.0.1` derrière un Jeton, même en local. Les serveurs se lancent au premier appel et s'arrêtent quand ils ne servent plus, et le Gateway répond aux Sessions depuis l'Instantané d'un serveur sans le lancer. Les Secrets sont chiffrés dans le Coffre et ne se relisent jamais en clair. La Config reste un fichier JSONC au format `mcpServers`, et l'UI ne la remplace pas : elle l'écrit.

## Operating Context

- Servie par le Gateway lui-même, sous `/ui/`, sur `localhost` (port 7337 en installation, 7338 en dev). Pas d'exposition sur Internet.
- Usage court et ponctuel, souvent pendant qu'une Session Claude Code attend ou vient d'échouer sur un tool.
- L'état se rafraîchit toutes les 2 secondes : un serveur peut changer d'état sous les yeux de l'utilisateur.
- Écrans : Serveurs (liste et détail d'un serveur, Profils), Secrets, Jetons, Sauvegarde, Réglages, plus un tableau de bord, un bandeau des Problèmes et un panneau des mises à jour.
- Les valeurs techniques sont omniprésentes : noms d'entrées, Noms exposés, commandes, variables d'env, versions de paquets, chemins.

## Capabilities and Constraints

- Front React, Tailwind 4 et shadcn/ui (primitives Radix) copiés dans `packages/ui/src/components/ui/`, icônes `lucide-react`. Embarqué dans le binaire compilé par Bun.
- CSP `default-src 'self'` : aucun asset externe, ni police ni script depuis un CDN, et aucun `<style>` injecté à l'exécution. Tout ce que l'UI charge est servi par le Gateway.
- Les retours d'action suivent un cycle unique, fixé par la spec (§11.6, « Retours d'action ») : blocage par ressource, indicateur après un délai, durée minimale, pas de squelette ni de mise à jour optimiste.
- Langue : français et anglais, au choix de l'utilisateur (spec, §11.7). Tous les écrans sont dans les deux langues. Un texte s'ajoute dans `packages/ui/src/i18n/fr` et `packages/ui/src/i18n/en`, jamais dans un composant : le lint le refuse. Les libellés doivent supporter des chaînes plus longues, sans largeur figée sur le texte.
- Vocabulaire : celui de `CONTEXT.md` à la racine du repo (Gateway, Serveur agrégé, Profil, Coffre, Secret, Jeton, En échec, Problème…), y compris dans les libellés de l'UI.
- Thème : l'UI suit `prefers-color-scheme`, sans sélecteur manuel. Les deux thèmes, clair et sombre, sont complets.
- Ouvert : la licence du repo public n'est pas choisie. Tout asset embarqué doit rester compatible avec une licence open source quelconque. Les polices embarquées, Spline Sans et Spline Sans Mono, sont sous SIL Open Font License 1.1, et leur `OFL.txt` est livré avec elles.

## Brand Commitments

- Nom : `umcp` (le binaire et le titre de l'onglet), repo `universal-mcp`.
- L'identité visuelle de la V1.5 se trouve dans `docs/design.md` (`packages/ui/DESIGN.md` en est un lien symbolique). Elle s'applique pendant le rework de l'UI. Tant que le rework n'est pas terminé, l'apparence actuelle (shadcn par défaut) n'engage rien.
- Icône : `docs/design/icon.svg`. Logotype : `docs/design/wordmark.svg`. `packages/ui/icon.svg` en est la copie.

## Evidence on Hand

- Spec : `docs/spec.md` (§11.6 pour le front), vocabulaire : `CONTEXT.md`, décisions : `docs/adr/`.
- Le prototype de la nouvelle identité (un Artifact « Banc d'essai umcp ») ne fait pas foi : `docs/design.md` l'emporte.
- Aucun utilisateur externe, témoignage ni mesure publiée à ce jour. Les mesures de RAM avant et après font partie des critères de succès, mais ne sont pas encore citables.

## Product Principles

1. L'état d'abord. L'utilisateur vient voir ce qui tourne, ce qui est en échec et pourquoi ; c'est ce qui se lit en premier sur chaque écran.
2. Une action, un retour, au bon endroit. Une erreur reste à côté de ce qui a échoué, et un succès visible se passe de message.
3. Le vocabulaire du domaine, sans jargon gratuit. Les mêmes mots que la Config et les logs, expliqués à la première rencontre pour qui n'a pas lu la spec.
4. Rien ne fuit. Un Secret ne se réaffiche jamais, un Jeton ne se montre qu'à sa création.
5. Local et autonome. Tout ce dont l'UI a besoin est dans le binaire.

## Accessibility & Inclusion

- Contraste WCAG AA pour toute paire texte/fond, en thème clair comme en sombre. 3:1 au moins pour les bordures de contrôles et les témoins d'état.
- La couleur ne porte jamais seule une information : un témoin d'état est toujours suivi de son libellé.
- Rien ne clignote ni ne bouge en dehors du cycle d'action.
- Le cycle d'action est accessible par construction : `aria-disabled` plutôt que `disabled`, `role="status"` « En cours » sur les indicateurs, `role="alert"` sur les erreurs locales, `prefers-reduced-motion` respecté.

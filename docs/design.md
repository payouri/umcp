---
name: umcp
description: UI d'administration du Gateway MCP local
colors:
  background: "oklch(0.155 0 0)"
  foreground: "oklch(0.95 0 0)"
  card: "oklch(0.195 0 0)"
  card-foreground: "oklch(0.95 0 0)"
  primary: "oklch(0.74 0.25 345)"
  primary-foreground: "oklch(0.16 0.04 345)"
  secondary: "oklch(0.235 0 0)"
  secondary-foreground: "oklch(0.95 0 0)"
  muted: "oklch(0.235 0 0)"
  muted-foreground: "oklch(0.72 0 0)"
  accent: "oklch(0.235 0 0)"
  accent-foreground: "oklch(0.95 0 0)"
  destructive: "oklch(0.72 0.19 32)"
  destructive-foreground: "oklch(0.17 0.03 32)"
  success: "oklch(0.85 0.19 150)"
  warning: "oklch(0.86 0.16 85)"
  warning-foreground: "oklch(0.86 0.16 85)"
  idle: "oklch(0.66 0 0)"
  border: "oklch(0.3 0 0)"
  input: "oklch(0.54 0 0)"
  ring: "oklch(0.74 0.25 345)"
  overlay: "oklch(0.08 0 0 / 0.7)"
  led-success: "oklch(0.85 0.19 150)"
  led-warning: "oklch(0.86 0.16 85)"
  led-destructive: "oklch(0.72 0.19 32)"
  led-idle: "oklch(0.66 0 0)"
  background-light: "oklch(0.975 0 0)"
  foreground-light: "oklch(0.2 0 0)"
  card-light: "oklch(0.995 0 0)"
  card-foreground-light: "oklch(0.2 0 0)"
  primary-light: "oklch(0.5 0.22 348)"
  primary-foreground-light: "oklch(0.99 0 0)"
  secondary-light: "oklch(0.955 0 0)"
  secondary-foreground-light: "oklch(0.2 0 0)"
  muted-light: "oklch(0.955 0 0)"
  muted-foreground-light: "oklch(0.45 0 0)"
  accent-light: "oklch(0.955 0 0)"
  accent-foreground-light: "oklch(0.2 0 0)"
  destructive-light: "oklch(0.53 0.19 32)"
  destructive-foreground-light: "oklch(0.99 0 0)"
  success-light: "oklch(0.47 0.13 152)"
  warning-light: "oklch(0.66 0.15 68)"
  warning-foreground-light: "oklch(0.5 0.11 70)"
  idle-light: "oklch(0.52 0 0)"
  border-light: "oklch(0.89 0 0)"
  input-light: "oklch(0.6 0 0)"
  ring-light: "oklch(0.5 0.22 348)"
  overlay-light: "oklch(0.2 0 0 / 0.45)"
  led-success-light: "oklch(0.6 0.17 150)"
  led-warning-light: "oklch(0.66 0.15 68)"
  led-destructive-light: "oklch(0.63 0.2 32)"
  led-idle-light: "oklch(0.6 0 0)"
  icon-tile: "#0c0c0c"
  icon-mark: "#ff54ce"
typography:
  caption:
    fontFamily: "Spline Sans, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.4
  body:
    fontFamily: "Spline Sans, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "Spline Sans, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 500
    lineHeight: 1.45
  card-title:
    fontFamily: "Spline Sans, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: 1.25
  page-title:
    fontFamily: "Spline Sans, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: 1.2
  rare-title:
    fontFamily: "Spline Sans, system-ui, sans-serif"
    fontSize: "24px"
    fontWeight: 600
    lineHeight: 1.2
  mono-inline:
    fontFamily: "Spline Sans Mono, ui-monospace, monospace"
    fontSize: "13px"
    fontWeight: 400
  mono-block:
    fontFamily: "Spline Sans Mono, ui-monospace, monospace"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  control: "2px"
  card: "3px"
  dialog: "4px"
  full: "9999px"
spacing:
  unit: "0.25rem"
sizes:
  control-height: "2.125rem"
  control-height-sm: "1.875rem"
shadows:
  floating-shadow-dark: "none"
  floating-shadow-light: "0 1px 2px oklch(0.2 0 0 / 0.06), 0 8px 24px -8px oklch(0.2 0 0 / 0.18)"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    height: "34px"
  button-outline:
    textColor: "{colors.foreground}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    height: "34px"
  button-outline-hover:
    backgroundColor: "{colors.accent}"
  button-ghost-hover:
    backgroundColor: "{colors.accent}"
  button-destructive:
    backgroundColor: "{colors.destructive}"
    textColor: "{colors.destructive-foreground}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    height: "34px"
  button-link:
    textColor: "{colors.primary}"
    typography: "{typography.label}"
  input:
    textColor: "{colors.foreground}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    height: "34px"
  switch-on:
    backgroundColor: "{colors.primary}"
    rounded: "{rounded.full}"
    width: "36px"
    height: "20px"
  nav-tab:
    textColor: "{colors.muted-foreground}"
    typography: "{typography.label}"
  nav-tab-hover:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.foreground}"
  nav-tab-active:
    textColor: "{colors.foreground}"
  status-badge:
    textColor: "{colors.foreground}"
    typography: "{typography.caption}"
    rounded: "{rounded.full}"
  card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.card-foreground}"
    rounded: "{rounded.card}"
  dialog:
    backgroundColor: "{colors.card}"
    textColor: "{colors.card-foreground}"
    rounded: "{rounded.dialog}"
  toast:
    backgroundColor: "{colors.secondary}"
    textColor: "{colors.secondary-foreground}"
    rounded: "{rounded.card}"
  code-block:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    typography: "{typography.mono-block}"
---

# Design System: umcp

Ce document fixe l'apparence de l'UI d'administration à partir de la V1.5. `packages/ui/DESIGN.md` est un lien symbolique vers ce fichier. Un agent qui travaille sur `packages/ui` l'applique tel quel : les tokens vont dans `packages/ui/styles.css` sous les noms donnés ici, et les composants de `packages/ui/src/components/ui/` suivent la section « Components ». Le contexte produit est dans `packages/ui/PRODUCT.md`, le comportement des actions dans la spec (§11.6), qui reste en vigueur.

Le frontmatter porte les tokens. Les clés sans suffixe sont le thème sombre, celles en `-light` le thème clair, et chaque clé correspond à la variable CSS du même nom (`primary` → `--primary`). Ce que le frontmatter ne sait pas porter (halo, mouvement, extraits de composants) est dans `packages/ui/.impeccable/design.json`, généré depuis ce fichier.

## Overview

**Creative North Star : « L'instrument de précision »**

L'UI se lit comme un instrument de précision : des surfaces calmes et denses, et des points de lumière néon là où il se passe quelque chose. Le néon sert de témoin. Il signale un état, le focus, l'élément actif et l'action principale. Il ne sert de décoration qu'à un seul endroit, le trait sous l'en-tête.

Le thème sombre est la référence et le thème clair en est dérivé. Les deux sont complets et passent l'AA.

**Key Characteristics :**

- neutres purs, sans teinte ; le magenta et les couleurs d'état sont les seules teintes de l'écran ;
- coins presque droits (2 à 4 px) ;
- densité d'outil : texte de base à 14 px, contrôles de 34 px ;
- mono pour toute valeur technique ;
- halo néon en sombre seulement, sur les témoins, le focus et l'élément actif.

## Colors

Les neutres sont purs (chroma 0) : le magenta et les états sont les seules teintes de l'écran. Les noms de tokens sont ceux de `styles.css`.

### Thème

L'UI suit le thème du système (`prefers-color-scheme`), sans sélecteur manuel. Les tokens sont définis pour les deux thèmes, donc un sélecteur pourra s'ajouter plus tard sans toucher aux couleurs.

Dans `styles.css`, les valeurs sombres vont sur `:root` avec `color-scheme: dark`, et les valeurs claires sous `@media (prefers-color-scheme: light)`.

### Thème sombre (référence)

| Token | Valeur | Rôle |
|---|---|---|
| `--background` | `oklch(0.155 0 0)` | Fond de page |
| `--foreground` | `oklch(0.95 0 0)` | Texte courant |
| `--card` | `oklch(0.195 0 0)` | Cartes, dialogues |
| `--card-foreground` | `oklch(0.95 0 0)` | Texte sur carte |
| `--primary` | `oklch(0.74 0.25 345)` | Magenta de marque : action principale, onglet actif, Switch activé |
| `--primary-foreground` | `oklch(0.16 0.04 345)` | Texte sur fond magenta |
| `--secondary` | `oklch(0.235 0 0)` | Surface au-dessus d'une carte (toast, survol) |
| `--secondary-foreground` | `oklch(0.95 0 0)` | Texte sur `--secondary` |
| `--muted` | `oklch(0.235 0 0)` | Fonds discrets |
| `--muted-foreground` | `oklch(0.72 0 0)` | Texte secondaire, légendes, en-têtes de colonnes |
| `--accent` | `oklch(0.235 0 0)` | Survol des boutons fantômes et des onglets |
| `--accent-foreground` | `oklch(0.95 0 0)` | Texte sur `--accent` |
| `--destructive` | `oklch(0.72 0.19 32)` | Vermillon : en échec, erreurs, bouton destructif |
| `--destructive-foreground` | `oklch(0.17 0.03 32)` | Texte sur fond vermillon |
| `--success` | `oklch(0.85 0.19 150)` | Vert : lancé |
| `--warning` | `oklch(0.86 0.16 85)` | Ambre : config manquante, avertissements |
| `--warning-foreground` | `oklch(0.86 0.16 85)` | Texte d'avertissement |
| `--idle` | `oklch(0.66 0 0)` | Gris éteint : endormi, arrêté, désactivé |
| `--border` | `oklch(0.3 0 0)` | Séparateurs, bordures de cartes |
| `--input` | `oklch(0.54 0 0)` | Bordures des champs, des listes et du Switch éteint |
| `--ring` | `oklch(0.74 0.25 345)` | Anneau de focus, barre `pending-bar` |
| `--overlay` | `oklch(0.08 0 0 / 0.7)` | Voile sous un dialogue |
| `--led-success` | `oklch(0.85 0.19 150)` | Témoin lancé |
| `--led-warning` | `oklch(0.86 0.16 85)` | Témoin config manquante |
| `--led-destructive` | `oklch(0.72 0.19 32)` | Témoin en échec |
| `--led-idle` | `oklch(0.66 0 0)` | Témoin endormi |
| `--halo` | `1` | Multiplicateur du halo (voir « Elevation & Depth ») |

### Thème clair (dérivé)

Le magenta et le vermillon gardent leur teinte dans une version plus profonde, qui tient en texte sur fond clair. Les témoins ont leurs propres tokens, plus vifs que les couleurs de texte.

| Token | Valeur |
|---|---|
| `--background` | `oklch(0.975 0 0)` |
| `--foreground` | `oklch(0.2 0 0)` |
| `--card` | `oklch(0.995 0 0)` |
| `--card-foreground` | `oklch(0.2 0 0)` |
| `--primary` | `oklch(0.5 0.22 348)` |
| `--primary-foreground` | `oklch(0.99 0 0)` |
| `--secondary`, `--muted`, `--accent` | `oklch(0.955 0 0)` |
| `--secondary-foreground`, `--accent-foreground` | `oklch(0.2 0 0)` |
| `--muted-foreground` | `oklch(0.45 0 0)` |
| `--destructive` | `oklch(0.53 0.19 32)` |
| `--destructive-foreground` | `oklch(0.99 0 0)` |
| `--success` | `oklch(0.47 0.13 152)` |
| `--warning` | `oklch(0.66 0.15 68)` |
| `--warning-foreground` | `oklch(0.5 0.11 70)` |
| `--idle` | `oklch(0.52 0 0)` |
| `--border` | `oklch(0.89 0 0)` |
| `--input` | `oklch(0.6 0 0)` |
| `--ring` | `oklch(0.5 0.22 348)` |
| `--overlay` | `oklch(0.2 0 0 / 0.45)` |
| `--led-success` | `oklch(0.6 0.17 150)` |
| `--led-warning` | `oklch(0.66 0.15 68)` |
| `--led-destructive` | `oklch(0.63 0.2 32)` |
| `--led-idle` | `oklch(0.6 0 0)` |
| `--halo` | `0` |

### Un état, une couleur, partout

Chaque état d'un Serveur agrégé a la même couleur sur tous les écrans : la liste, le détail, le bandeau, les badges.

| État | Témoin | Texte |
|---|---|---|
| Lancé | `--led-success` | `--success` |
| Endormi, arrêté, désactivé | `--led-idle` | `--idle` |
| Config manquante, avertissement | `--led-warning` | `--warning-foreground` |
| En échec, crashé, erreur | `--led-destructive` | `--destructive` |

### Contraste

Ratios WCAG calculés depuis les valeurs oklch ci-dessus (conversion en sRGB, couleurs hors gamut ramenées dans le gamut). Cible : 4,5:1 pour le texte, 3:1 pour les bordures de contrôles et les témoins.

| Paire | Sombre | Clair |
|---|---|---|
| `--foreground` / `--background` | 16,9 | 16,8 |
| `--foreground` / `--card` | 15,8 | 17,9 |
| `--foreground` / `--secondary` | 14,4 | 15,9 |
| `--muted-foreground` / `--background` | 7,9 | 6,9 |
| `--muted-foreground` / `--card` | 7,4 | 7,3 |
| `--muted-foreground` / `--secondary` | 6,7 | 6,5 |
| `--primary-foreground` / `--primary` | 6,9 | 6,4 |
| `--primary` / `--card` (lien, texte magenta) | 6,5 | 6,5 |
| `--destructive-foreground` / `--destructive` | 6,9 | 5,6 |
| `--destructive` / `--card` | 6,6 | 5,7 |
| `--success` / `--card` | 12,4 | 6,3 |
| `--warning-foreground` / `--card` | 11,8 | 6,1 |
| `--idle` / `--card` | 5,9 | 5,4 |
| `--input` / `--card` (3:1) | 3,6 | 3,9 |
| `--input` / `--background` (3:1) | 3,9 | 3,7 |
| `--led-success` / `--card` (3:1) | 12,4 | 3,6 |
| `--led-warning` / `--card` (3:1) | 11,8 | 3,2 |
| `--led-destructive` / `--card` (3:1) | 6,6 | 3,8 |
| `--led-idle` / `--card` (3:1) | 5,9 | 3,9 |

### Named Rules

**La règle du texte opaque.** Pas d'opacité sur du texte. Un texte atténué prend `--muted-foreground`, jamais `opacity-80` ou une couleur mélangée : c'est ce qui faisait tomber le suffixe du bandeau à 3,86:1 dans la V1. Le style désactivé (opacité 50 %) est le seul cas permis, parce que les contrôles désactivés sont exemptés.

**La règle du magenta.** Le magenta ne veut jamais dire « problème ». Le vermillon (teinte 32) porte l'échec et le destructif. Il a été choisi assez loin du magenta (teinte 345) pour qu'un bouton principal ne se lise pas comme une alerte.

## Typography

**Body Font :** Spline Sans (avec `system-ui, sans-serif`)
**Mono Font :** Spline Sans Mono (avec `ui-monospace, monospace`)

**Polices.** Les deux sont sous SIL Open Font License 1.1 ([Spline Sans](https://github.com/SorkinType/SplineSans/blob/main/OFL.txt), [Spline Sans Mono](https://github.com/SorkinType/SplineSansMono/blob/main/OFL.txt)), ce qui permet de les embarquer dans le binaire quelle que soit la licence du repo public, à condition de livrer le texte de la licence avec elles.

- Fichiers : les woff2 variables (axe `wght` de 300 à 700), réduits aux plages `latin` et `latin-ext`, soit environ 65 Ko pour la sans et 51 Ko pour la mono. Ils sont servis par le Gateway comme les autres assets, et la CSP `default-src 'self'` interdit tout CDN.
- Les fichiers `OFL.txt` sont livrés à côté des polices.
- Piles : `"Spline Sans", system-ui, sans-serif` et `"Spline Sans Mono", ui-monospace, monospace`. La mono n'a pas l'espace fine insécable (U+202F) : le navigateur la prend dans la police de repli, d'où l'importance de garder `system-ui` et `ui-monospace` dans les piles.
- Chiffres tabulaires (`font-feature-settings: "tnum"`) sur tout le texte, pour que les colonnes de métriques s'alignent.

**Graisses.** 400 pour le texte, 500 pour les libellés, boutons, onglets et noms en mono, 600 pour les titres. La mono n'utilise que 400 et 500.

### Hierarchy

| Rôle | Taille | Interligne | Graisse | Usage |
|---|---|---|---|---|
| Légende | 12 px | 1,4 | 400 ou 500 | En-têtes de colonnes, aides sous les champs, badges |
| Texte | 14 px | 1,45 | 400 | Texte courant, contrôles, onglets |
| Titre de carte | 16 px | 1,25 | 600 | Titres de carte et de dialogue |
| Titre de page | 20 px | 1,2 | 600 | Titre d'un écran, nom d'un serveur sur son détail (en mono) |
| Titre rare | 24 px | 1,2 | 600 | Écran de connexion, états vides |

La mono en ligne avec du texte passe à 13 px : sa chasse plus large la fait paraître plus grosse à taille égale. En bloc (stderr, commande), elle reste à 13 px avec un interligne de 1,5.

### Named Rules

**La règle de la mono.** Passent en mono les noms d'entrées, les Noms exposés, les paquets et leurs versions, les noms de Secrets et de Jetons, les variables d'env, les commandes, les chemins, le stderr. Le texte d'interface, les libellés et les messages restent en sans.

## Layout

**Grille.** `--spacing: 0.25rem` (4 px), la base dont Tailwind 4 tire tous ses espacements. Les marges internes et les écarts sont des multiples de ce pas.

**Densité.** Texte de base à 14 px, contrôles de 34 px de haut (`--control-height: 2.125rem`), 30 px pour la petite taille (`--control-height-sm: 1.875rem`). À 390 px de large, toute cible cliquable atteint 24 px de haut, par sa taille ou par l'espace autour : le Switch (20 px) garde 4 px libres au-dessus et en dessous.

**Largeurs.** Le contenu et l'en-tête s'arrêtent à 1024 px (`max-w-5xl`). La page d'un Profil et son en-tête vont jusqu'à 1440 px (`max-w-[90rem]`), pour ses 240 px de panneau et la description des tools sur la ligne de leur nom.

**Ce qui reste à l'écran.** Dès 768 px, l'en-tête de la coquille colle en haut de tous les écrans. Sur la page d'un Profil, le panneau des serveurs, la barre d'outils des tools et l'en-tête de leur groupe (ou des colonnes de la matrice) collent dessous, si la fenêtre a aussi 576 px de haut (variante `roomy`). Chaque barre publie sa hauteur dans une variable CSS (`usePublishedHeight`), et ce qui colle à côté d'elle s'y réfère. Un contrôle atteint au clavier ne s'arrête jamais sous une barre.

**Empilement.** 10 pour ce qui colle dans la page (en-têtes de groupe, barre d'action, détail d'un tool), 20 pour la barre d'outils, 30 pour l'en-tête, 40 pour les dialogues, 50 pour les listes déroulantes et le lien d'évitement.

## Elevation & Depth

Pas d'ombre portée en sombre : la profondeur vient de trois paliers (`--background`, `--card`, `--secondary`) et des bordures. Le dialogue se détache par le voile `--overlay`. En clair, seuls le dialogue et le toast ont une ombre, portée par `--floating-shadow` (`none` en sombre) : `0 1px 2px oklch(0.2 0 0 / 0.06), 0 8px 24px -8px oklch(0.2 0 0 / 0.18)`.

### Shadow Vocabulary

Le halo n'existe qu'en sombre. Chaque valeur se multiplie par `--halo`, qui vaut 0 en clair et l'éteint sans autre règle.

| Élément | Halo (sombre) |
|---|---|
| Témoin | `box-shadow: 0 0 calc(3px * var(--halo)) var(--c), 0 0 calc(10px * var(--halo)) color-mix(in oklab, var(--c) 70%, transparent)` |
| Anneau de focus | `0 0 calc(10px * var(--halo)) color-mix(in oklab, var(--ring) 60%, transparent)` |
| Soulignement de l'onglet actif | `0 0 calc(8px * var(--halo)) var(--primary)` |
| Trait sous l'en-tête | `0 calc(6px * var(--halo)) calc(14px * var(--halo)) calc(-10px * var(--halo)) var(--primary)` |
| Cadre d'un élément en échec | `0 0 calc(18px * var(--halo)) calc(-6px * var(--halo)) var(--destructive)` |

### Named Rules

**La règle du halo.** Jamais de halo sur du texte, une carte ordinaire, un champ ou une ligne de liste.

**La règle de la bordure néon.** La seule décoration permanente est le trait de 1 px en `--primary` sous l'en-tête de la coquille. Les dialogues ont aussi une bordure `--primary`. Un élément qui demande l'attention (le cadre d'un serveur en échec) prend une bordure de sa couleur d'état, pas de la marque. Aucune autre bordure néon.

## Shapes

**Rayons.** `--radius: 2px` pour les boutons, champs, listes et onglets. `--radius-card: 3px` pour les cartes, les alertes et le toast, `--radius-dialog: 4px` pour les dialogues. Le Switch, les badges et les témoins sont ronds. Ces coins presque droits sont une bonne part de ce qui sépare l'UI de shadcn.

**Bordures.** 1 px partout. `--border` pour les séparateurs et les cartes, `--input` pour tout ce qu'on peut saisir ou basculer.

## Components

Une règle par composant de `packages/ui/src/components/ui/`. Le comportement (blocage, `aria-disabled`, `data-pending`, `working`) ne change pas : il suit le §11.6.

**Mouvement.** Transitions de couleur de 120 à 150 ms. Les seules animations sont celles du cycle d'action (§11.6). Avec `prefers-reduced-motion`, elles deviennent les états fixes que décrit la spec.

### Témoin

Un rond de 8 px, toujours suivi de son libellé : la couleur n'est jamais la seule information. Il ne clignote pas. Le mouvement est réservé au cycle d'action (`pending-pulse`, `pending-bar`), et un témoin qui pulse se lirait comme « en cours ».

### Buttons

34 px de haut (30 px en `sm`), `--radius`, libellé en 14 px 500, icône de 16 px.

- `default` : fond `--primary`, texte `--primary-foreground`. Une seule action principale par zone.
- `outline` : bordure `--input`, fond transparent, survol `--accent`.
- `ghost` : rien au repos, survol `--accent`.
- `destructive` : fond `--destructive`, texte `--destructive-foreground`, au lieu du `text-white` codé en dur de la V1.
- `link` : texte `--primary`, souligné au survol.

### Badge d'état

Une pastille ronde avec bordure `--border`, un témoin de 8 px et le libellé en 12 px 500, texte `--foreground`. Elle remplace les variantes teintées de la V1 (fond à 15 %). Dans une ligne de liste, l'état s'écrit sans pastille, en témoin plus libellé dans la couleur de texte de l'état.

### Alerte

Fond `--card`, bordure 1 px de la couleur d'état, témoin ou icône de cette couleur, texte en `--foreground`. Le texte n'est pas coloré, ce qui garde l'AA sans effort. `DismissibleAlert` garde son bouton fantôme qui nomme ce qui a échoué.

### Inputs / Fields

Champ, zone de texte, liste : 34 px de haut, fond transparent, bordure `--input`, `--radius`. Placeholder en `--muted-foreground`. En erreur : bordure `--destructive`, `aria-invalid="true"`, message en `--destructive` sous le champ (`FieldError`), relié par `aria-describedby`. Quand un champ d'une rangée a un message, les autres restent alignés en haut. Dans les formulaires de création en rangée (Secret, Jeton, Profil) et sous une valeur de Secret, une aide de 12 px en `--muted-foreground` (`FieldMessage`, `FieldHelp`) est là dès le départ, et l'avertissement ou l'erreur, en 14 px, prend sa place. La hauteur du message le plus long est réservée, une ligne dans un champ large et deux dans un champ étroit : rien ne bouge pendant la frappe. Ces messages tiennent donc en deux lignes à 390 px. Les valeurs techniques s'y saisissent en mono.

- **Switch.** 36 × 20 px. Éteint : bordure et pouce `--input`. Allumé : fond et bordure `--primary`, pouce `--primary-foreground`.
- **Case à cocher.** Native, 16 px, `accent-color: var(--primary)`.

### Envoi d'un formulaire

Le bouton d'envoi reste actif, et l'envoi mène au champ en erreur. Un bouton éteint ne dit pas ce qui manque, et un lecteur d'écran ne le trouve pas toujours.

- Une saisie vide n'est marquée qu'à l'envoi. Une saisie invalide l'est pendant la frappe.
- À l'envoi, tous les champs en erreur sont marqués, et le premier dans l'ordre de la page prend le focus (`useErrorFocus`). Une section repliée s'ouvre d'abord. Une faute qu'aucun champ ne porte mène à la liste des erreurs.
- L'anneau se voit même après un clic de souris, sur un radio, une liste ou un champ de fichier compris (`focusWithRing`).
- Un refus du Gateway qui vise un champ suit la même règle : Jeton refusé, nom déjà pris, phrase de passe fausse. Un autre échec reste une alerte, et le focus ne bouge pas.
- Le message dit quoi faire : « Donnez un nom au Jeton. »

Seule l'action en cours bloque le bouton (§11.6).

### Arrivée sur une page

Chaque page a un seul `h1`, posé par `PageTitle`, qui écrit aussi le titre de l'onglet (« Jetons · umcp ») et reçoit le focus. Il est là pendant le chargement, et quand la page ou ce qu'elle nomme n'existe pas.

| Arrivée | Défilement | Focus |
|---|---|---|
| Lien vers un élément précis (bandeau des Problèmes) | jusqu'à l'élément | l'élément |
| `/add` et la connexion | en haut | leur champ, avec l'anneau |
| Autre page, par un lien ou par le code | en haut | le `h1`, sans anneau |
| Précédent ou Suivant | la position quittée, une fois le contenu chargé | le `h1`, sans anneau |
| Premier chargement | celui du navigateur | celui du navigateur, sauf `/add` et la connexion |

Seules `/add` et la connexion sont faites pour une action. Une page qui contient aussi un formulaire s'ouvre sur son titre. Un départ que l'opérateur annule ne bouge ni la page ni le brouillon.

« Aller au contenu » est le premier arrêt de Tab. Il ne se voit qu'avec le focus.

### Navigation

- **Onglets.** Texte `--muted-foreground` en 14 px 500. Au survol, texte `--foreground` sur `--accent`. L'onglet actif a un texte `--foreground` et un soulignement de 2 px en `--primary`, avec halo. Il reste actif sur les pages filles (le détail d'un serveur et l'ajout gardent « Serveurs » actif).
- **En-tête de la coquille.** Icône de 26 px, logotype, onglets, puis le Jeton en cours et la déconnexion à droite. Trait de 1 px en `--primary` dessous.

### Cards / Containers

- **Carte.** Fond `--card`, bordure `--border`, rayon de 3 px, pas d'ombre en sombre. Titre en 16 px 600.
- **Dialogue.** Fond `--card`, bordure `--primary`, rayon de 4 px, sur `--overlay`. Titre en 16 px 600, boutons alignés à droite. L'action destructive est à droite, et le focus va d'abord sur « Annuler ». À la fermeture, il revient à ce qui a ouvert le dialogue, ou au `h1` si ce contrôle n'existe plus. Toute action destructive passe par `ConfirmDialog`.
- **Toast (sonner).** Fond `--secondary`, bordure `--border`, rayon de 3 px, ombre en clair seulement. Ses styles viennent de `styles.css`, la CSP refusant le `<style>` que sonner injecte.

### Liste de serveurs

Lignes séparées par `--border`, métriques alignées à droite en chiffres tabulaires, nom de l'entrée en mono 500 et paquet en mono 12 px `--muted-foreground` dessous. Les paquets longs passent à la ligne.

### Section repliable

Un `<details>` natif, pour ce qui sert rarement : les « Réglages avancés » d'une entrée (les trois délais et la mémoire maximale). Le résumé est en 14 px 500, précédé d'un chevron de 16 px qui pivote de 90° à l'ouverture (transition de 150 ms), avec l'anneau de focus des contrôles. Fermée au repos, elle s'ouvre d'emblée si l'un de ses champs a une valeur, et s'ouvre seule dès qu'une erreur tombe sur l'un d'eux : une faute ne reste jamais cachée. Le contenu garde l'écart de 20 px des champs du formulaire, et ne reçoit ni bordure ni fond.

### Barre d'action collée

La barre d'une page dont la liste peut s'allonger (l'ajout de serveurs, le brouillon d'un Profil) : `position: sticky` au bas de l'écran, fond `--background`, filet de 1 px `--border` au-dessus, 12 px de marge verticale. À gauche, le compte en 14 px (« 2 entrées à importer »), à droite l'action principale de la zone, seule en `--primary`. Elle n'a ni ombre ni halo, et disparaît quand il n'y a plus rien à faire. Elle ne cache ni le dernier champ de la page, puisqu'elle est dans le flux, ni un champ atteint au clavier : `styles.css` réserve sa hauteur en `scroll-padding-bottom` tant qu'elle est là (`[data-sticky-bar]`).

### Matrice des tools

Un bouton à bascule par tool : 24 px de haut, 13 px, bordure `--input`. Montré, il a le fond `--accent`, le texte `--foreground` et une coche `--primary` ; masqué, le texte passe en `--muted-foreground` et la coche garde sa place, donc rien ne bouge au clic. La bordure est en tirets quand le brouillon change le tool, et en `--foreground` pour celui dont le détail est affiché. Le détail est une carte à droite dès 1536 px, et une bande de 7 rem collée en bas en dessous.

### Bloc de code et stderr

Fond `--background`, bordure `--border`, mono 13 px, interligne de 1,5. Le texte passe à la ligne plutôt que d'être coupé. Bouton « Copier » en haut à droite.

### Focus et cycle d'action

- **Anneau de focus.** `outline: 2px solid var(--ring)`, décalé de 2 px, avec halo en sombre. Le même sur tous les contrôles. Quand le code déplace le focus vers un champ, `data-focus-shown` le montre jusqu'à ce que le focus en parte.
- **En cours (`data-pending`).** Inchangé : opacité 50 % sur les contrôles de la ressource, `pending-pulse` sur le contrôle qui travaille, `pending-bar` en `--ring` sous la liste qui travaille.

## Do's and Don'ts

### Do:

- **Do** passer chaque couleur par un token de ce document.
- **Do** donner à un état la même couleur sur tous les écrans, d'après le tableau « Un état, une couleur, partout ».
- **Do** suivre chaque témoin de son libellé.
- **Do** écrire toute valeur technique en Spline Sans Mono.
- **Do** garder une seule action principale (`--primary`) par zone.

### Don't:

- **Don't** reprendre le gris-bleu et les arrondis de shadcn par défaut.
- **Don't** utiliser de dégradés, de verre dépoli, d'illustrations ni d'emojis.
- **Don't** mettre de halo sur du texte ou sur une surface entière, qui donne tout de suite un air de jeu vidéo.
- **Don't** coder une couleur en dur dans un composant.
- **Don't** atténuer un texte par l'opacité.
- **Don't** faire clignoter ou pulser un témoin.

## Icône et logotype

- **Icône** : [`docs/design/icon.svg`](design/icon.svg). Un « u » magenta, lumineux, dans un cadre magenta, sur une tuile presque noire qui la garde lisible sur un onglet clair comme sombre. Elle reste lisible à 16 px. Elle a remplacé `packages/ui/icon.svg`, qui en est désormais une copie. Dans l'UI, ses deux couleurs sont les tokens `--icon-tile` et `--icon-mark`, les mêmes dans les deux thèmes.
- **Logotype** : [`docs/design/wordmark.svg`](design/wordmark.svg). « umcp » en Spline Sans Mono 600, converti en tracés pour avoir le même rendu partout, y compris dans le README sur GitHub où la police n'est pas chargée. Il passe en clair ou en sombre selon `prefers-color-scheme`. Dans l'UI, le même tracé prend `currentColor`.
- L'icône et le logotype vont côte à côte, l'icône à gauche, avec 8 px d'écart. Le logotype fait 18 px de haut dans l'en-tête (le prototype l'affichait à 24 px, un peu gros), l'icône 26 px.

## Prototype

Le prototype qui a servi à ces choix, avec les variantes écartées, est l'Artifact « Banc d'essai umcp ». Il ne fait pas foi : ce document l'emporte. Le panneau de réglage qui l'accompagnait pendant le rework n'existe plus, et les valeurs adoptées sont dans `styles.css` et ici.

## Contraintes issues de la critique

La critique de l'UI V1 (`/impeccable critique`, 20/40) a relevé des défauts qui se règlent dans les tokens. Ils sont couverts ici :

- le bouton destructif à 2,90:1 en sombre, couvert par `--destructive-foreground` et un vermillon à 6,9:1 ;
- les bordures de champs et du Switch à 1,4:1, couvertes par `--input` à 3,6:1 au moins ;
- la couleur d’« Arrêt inattendu » qui change d'un écran à l'autre, couverte par le tableau « Un état, une couleur, partout » ;
- l'absence de mono pour les valeurs techniques, couverte par Spline Sans Mono ;
- le suffixe du bandeau à 3,86:1 dû à `opacity-80`, couvert par la règle du texte opaque.

Les défauts de parcours et de contenu relevés par la même critique (ordre du détail d'un serveur, confirmation des révocations, bandeau des Problèmes, textes) sortent du périmètre de la V1.5 et se suivent à part.

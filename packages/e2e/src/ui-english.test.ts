import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { Browser, type BrowserPage } from 'happy-dom';
import {
  echoMcpServers,
  type RunningBinary,
  startBinary,
  waitFor,
} from './harness.ts';
import { umcpBin } from './umcp-bin.ts';

// The front as the binary embeds it, on the real API. The Config is broken on
// purpose: a Problem, a cause and an absent Secret each have their sentence.
let binary: RunningBinary;
let browser: Browser;

beforeAll(async () => {
  if (!existsSync(umcpBin())) {
    throw new Error(`no binary at ${umcpBin()}: run "bun run build" first`);
  }
  binary = await startBinary({
    configText: JSON.stringify({
      mcpServers: {
        ...echoMcpServers,
        broken: { command: 'umcp-no-such-command' },
        locked: {
          ...echoMcpServers.echo,
          env: { API_KEY: `\${secret:locked/API_KEY}` },
        },
        refused: { command: 'npx', args: ['-y', 'some-package@^3'] },
      },
      profiles: { dev: ['echo', 'gone'] },
      settings: { gatewayMemoryMax: '1M' },
    }),
    secrets: { 'echo/UNUSED': 'some long value' },
    allowDegraded: true,
  });
  browser = new Browser({
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
      handleDisabledFileLoadingAsSuccess: true,
    },
  });
});
afterAll(async () => {
  await browser?.close();
  await binary?.stop();
});

/** The words of the French catalogue that hold no accent and no other sign. */
const FRENCH_WORDS =
  'le|la|les|un|une|des|du|est|et|de|pas|pour|sur|dans|ce|se|sans|aucune?|serveurs?|valeur|nom|jetons?|profils?|coffre|' +
  'ajouter|aller|annuler|composer|copier|enregistrer|garder|importer|quitter|relancer|restaurer|retirer|supprimer|' +
  'actif|alerte|appels|autre|choisis|clair|avertissements?|bloc|commande|connexion|conteneur|crashs|critique|dernier|destructif|en double|' +
  'en cours|endormi|environnement|erreur|fichier|filtre|inconnu|introuvable|invalide|langue|lecture|manquante|masque|nouveau|' +
  'document openapi|retenus?|sauvegarde|tous|urgence|vide|visibles';

/** A letter, a word or a space before a sign that French writes and English does not. */
const FRENCH = new RegExp(
  `[àâçéèêëîïôùûü«»]|\\p{L} [?!:;](?!\\S)|\\b(?:${FRENCH_WORDS})\\b`,
  'iu',
);

const SPOKEN = [
  'aria-label',
  'aria-description',
  'title',
  'placeholder',
  'alt',
];

/** Every text of the page, those only a screen reader says included. */
function texts({ mainFrame: { document } }: BrowserPage): string[] {
  const found = [document.title];
  for (const element of document.body.querySelectorAll('*')) {
    // The choice of the language names each language in itself.
    if (element.closest('body [lang]') !== null) continue;
    for (const name of SPOKEN) found.push(element.getAttribute(name) ?? '');
    for (const child of element.childNodes) {
      if (child.nodeType === child.TEXT_NODE) found.push(child.textContent);
    }
  }
  return found.map((text) => text.trim()).filter((text) => text !== '');
}

const frenchTexts = (page: BrowserPage) =>
  texts(page).filter((text) => FRENCH.test(text));

async function waitForText(page: BrowserPage, text: string): Promise<void> {
  try {
    await waitFor(() => texts(page).includes(text) || undefined, text, {
      ms: 10_000,
    });
  } catch (error) {
    throw new Error(`the page says:\n${texts(page).join('\n')}`, {
      cause: error,
    });
  }
}

function click(page: BrowserPage, selector: string): void {
  const button = page.mainFrame.document.querySelector(selector);
  if (button === null) throw new Error(`no ${selector} on the page`);
  button.dispatchEvent(
    new page.mainFrame.window.MouseEvent('click', {
      bubbles: true,
      cancelable: true,
    }),
  );
}

function signIn(page: BrowserPage, token: string): void {
  const { window, document } = page.mainFrame;
  const field = document.querySelector('input');
  if (field === null) throw new Error('no field for the token on the page');
  // React ignores a value set on the element itself: it watches that setter.
  Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value',
  )?.set?.call(field, token);
  field.dispatchEvent(new window.Event('input', { bubbles: true }));
  click(page, 'button[type="submit"]');
}

/** Each screen, with a text it only shows once its data is there. */
const SCREENS = [
  ['/', 'Restart echo'],
  ['/servers/echo', 'Exits the process, as a crash would.'],
  ['/servers/broken', 'The process wrote nothing to stderr.'],
  ['/servers/locked', 'Reveal the value of API_KEY'],
  ['/servers/refused', 'The entry is invalid: fix it below.'],
  ['/servers/nope', 'No server is named nope.'],
  ['/profiles/dev', 'All but the hidden ones'],
  ['/profiles/nope', 'No profile is named nope.'],
  ['/add', 'Fill in a form'],
  ['/secrets', 'No entry uses it yet.'],
  ['/tokens', 'Used by this UI'],
  ['/backup', 'Read file'],
  ['/settings', 'Log level'],
  ['/nowhere', 'Page not found'],
] as const;

test('every screen of the binary reads in English', async () => {
  const page = browser.newPage();
  await page.goto(`${binary.origin}/ui/`);
  await waitForText(page, 'Paste a Gateway token to manage your servers.');

  // The check itself sees French when there is some.
  click(page, 'button[lang="fr"]');
  await waitForText(page, 'Où trouver un Jeton ?');
  expect(frenchTexts(page)).not.toEqual([]);

  click(page, 'button[lang="en"]');
  await waitForText(page, 'Where do I find a token?');
  expect(frenchTexts(page)).toEqual([]);

  signIn(page, binary.token);
  for (const [path, text] of SCREENS) {
    page.mainFrame.window.history.pushState(null, '', `/ui${path}`);
    await waitForText(page, text);
    expect({ path, french: frenchTexts(page) }).toEqual({ path, french: [] });
  }
}, 60_000);

// Plugin oxlint de la regle umcp-ui/no-raw-text, branche dans .oxlintrc.json.
// oxlint charge un plugin par son export par defaut.

type Node = {
  type: string;
  parent?: Node | null;
  value?: unknown;
  name?: unknown;
  operator?: string;
  object?: Node;
  property?: Node;
  callee?: Node;
  arguments?: Node[];
  key?: Node;
  test?: Node;
  body?: Node;
  id?: Node;
  left?: Node;
  openingElement?: Node;
};
type Template = Node & { quasis: { value: { cooked: string } }[] };
type Context = {
  report: (diagnostic: { node: Node; message: string }) => void;
};
type Check = (text: string) => boolean;

const message = (text: string) =>
  `Texte ecrit en dur : « ${text} ». L'UI existe en francais et en anglais (spec 11.7) : ecrire la phrase dans packages/ui/src/i18n/fr et packages/ui/src/i18n/en, puis la lire par useTexts(). Une commande, une cle ou un chemin se met dans <code>. Une exception ajoutee dans la config ne passera pas la revue.`;

const TEXT_NAME =
  /(label|text|title|hint|description|placeholder|message|help)$/i;
/** `done` est la phrase que CopyButton affiche une fois la copie faite. */
const OTHER_TEXT_NAMES = new Set(['alt', 'children', 'done']);
/** Ailleurs qu'en attribut, ces noms designent aussi une variante de style. */
const FAULT_ATTRIBUTES = new Set(['error', 'warning']);
const TOASTS = new Set([
  'toast',
  'error',
  'info',
  'loading',
  'message',
  'success',
  'warning',
]);
const LOOKUPS = new Set([
  'endsWith',
  'get',
  'has',
  'includes',
  'indexOf',
  'startsWith',
]);
const TRANSPARENT = new Set([
  'ArrayExpression',
  'ConditionalExpression',
  'LogicalExpression',
  'TemplateLiteral',
  'TSAsExpression',
  'TSSatisfiesExpression',
]);

const IDENTIFIER =
  /^(?!.*[A-Z][a-z])(?:[A-Z]+|(?=.*[\d/_~@$.-])[\w/~@${}.:-]*[\w/}])$/;
const ACCENT = /[^\P{L}\p{ASCII}]/u;

/** Des mots, en dehors du nom du produit. */
const isText: Check = (text) => /\p{L}/u.test(text.replace(/\bumcp\b/g, ''));

/** L'exemple d'un champ peut etre un nom ou une cle, qui ne se traduit pas. */
const isTextNotIdentifier: Check = (text) =>
  isText(text) && !IDENTIFIER.test(text);

/** Pour une chaine dont l'endroit ne dit pas si elle s'affiche. */
const looksDisplayed: Check = (text) =>
  /^\P{L}*\p{Lu}(?:\p{Ll}+(?!\p{L})|.*\s\p{Ll}{2,})/su.test(text) ||
  ACCENT.test(text);

/** Un `label` en minuscules et en un mot peut etre une cle du catalogue. */
const isTextNotKey: Check = (text) =>
  looksDisplayed(text) || (isText(text) && /\s/.test(text));

const nameOf = (node: Node | undefined): string => {
  const name = node?.name ?? node?.value;
  return typeof name === 'string' ? name : '';
};

const isTextName = (name: string) =>
  TEXT_NAME.test(name) || OTHER_TEXT_NAMES.has(name);

const isInCode = (node: Node | null | undefined): boolean =>
  node != null &&
  (nameOf(node.openingElement?.name as Node | undefined) === 'code' ||
    isInCode(node.parent));

/** `xs.map((x) => node)` et `[node].join(' ')` affichent `node`. */
function listCall(node: Node): Node | undefined {
  const { parent } = node;
  const call = parent?.parent;
  if (parent == null || call?.type !== 'CallExpression') return undefined;
  const mapped =
    parent.type === 'ArrowFunctionExpression' &&
    parent.body === node &&
    nameOf(call.callee?.property) === 'map';
  const joined =
    parent.type === 'MemberExpression' &&
    parent.object === node &&
    nameOf(parent.property) === 'join';
  return mapped || joined ? call : undefined;
}

/** L'expression la plus large dont la chaine peut etre la valeur. */
function valueRoot(node: Node): Node {
  const { parent } = node;
  if (parent == null || parent.test === node) return node;
  const joins = parent.type === 'BinaryExpression' && parent.operator === '+';
  if (joins || TRANSPARENT.has(parent.type)) return valueRoot(parent);
  const call = listCall(node);
  return call === undefined ? node : valueRoot(call);
}

function checkForArgument(call: Node, argument: Node): Check | undefined {
  const { callee } = call;
  const owner = callee?.type === 'MemberExpression' ? callee.object : callee;
  const method = nameOf(callee?.property ?? callee);
  if (callee?.type === 'Super' || LOOKUPS.has(method)) return undefined;
  const shown =
    nameOf(owner) === 'toast' &&
    TOASTS.has(method) &&
    call.arguments?.[0] === argument;
  return shown ? isText : looksDisplayed;
}

function checkForAttribute(attribute: Node): Check {
  const name = nameOf(attribute.name as Node);
  if (name === 'placeholder') return isTextNotIdentifier;
  return isTextName(name) || FAULT_ATTRIBUTES.has(name)
    ? isText
    : looksDisplayed;
}

function checkForVariable(target: Node | undefined): Check | undefined {
  const name = nameOf(target?.property ?? target);
  // Le nom d'une police.
  if (name === 'family') return undefined;
  return isTextName(name) ? isTextNotKey : looksDisplayed;
}

/** Ce qui fait d'une chaine un texte, d'apres l'endroit ou elle est ecrite. */
function checkFor(node: Node): Check | undefined {
  const root = valueRoot(node);
  const parent = root.parent ?? { type: 'Program' };
  switch (parent.type) {
    case 'JSXAttribute':
      return checkForAttribute(parent);
    case 'JSXExpressionContainer':
      if (parent.parent?.type === 'JSXAttribute') {
        return checkForAttribute(parent.parent);
      }
      return isInCode(parent) ? undefined : isText;
    case 'Property':
      return parent.key === root ? undefined : checkForVariable(parent.key);
    case 'VariableDeclarator':
      return checkForVariable(parent.id);
    case 'AssignmentExpression':
    case 'AssignmentPattern':
      return checkForVariable(parent.left);
    case 'CallExpression':
      return checkForArgument(parent, root);
    case 'NewExpression':
      return /(Error|RegExp)$/.test(nameOf(parent.callee))
        ? undefined
        : looksDisplayed;
    // Une chaine comparee, un type ou un chemin d'import ne s'affiche pas.
    case 'BinaryExpression':
    case 'SwitchCase':
    case 'TSLiteralType':
    case 'ImportDeclaration':
      return undefined;
    default:
      return looksDisplayed;
  }
}

const noRawText = {
  meta: { type: 'problem' },
  create: (context: Context) => {
    const refuse = (node: Node, text: string) =>
      context.report({ node, message: message(text.trim()) });
    return {
      JSXText(node: Node) {
        const text = String(node.value);
        if (isText(text) && !isInCode(node)) refuse(node, text);
      },
      Literal(node: Node) {
        const { value } = node;
        if (typeof value === 'string' && checkFor(node)?.(value) === true) {
          refuse(node, value);
        }
      },
      TemplateLiteral(node: Template) {
        const parts = node.quasis.map(({ value }) => value.cooked);
        // Un chiffre tient la place de chaque valeur : un identifiant compose en
        // reste un.
        if (checkFor(node)?.(parts.join('0')) === true) {
          refuse(node, parts.join('…'));
        }
      },
    };
  },
};

export default {
  meta: { name: 'umcp-ui' },
  rules: { 'no-raw-text': noRawText },
};

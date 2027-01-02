// Removes the whitespace between the parts of an HTML table from `html` templates: between rows, cells,
// sections, columns and the caption, and never inside a cell or a caption. CSS gives such whitespace no box,
// whatever `white-space` says, so it cannot show. Everywhere else it can, and a build does not see the CSS
// that decides (#1119).
import MagicString, { type SourceMap } from 'magic-string';
import { parseSync, type ESTree } from 'vite';
import { isNode, patternNames } from './exported-state.js';

/** Stands for a `${value}` in the markup. A template cannot contain it: the HTML parser replaces it. */
const VALUE = '\0';

/** One piece of markup: a comment, a tag with its name, or text up to the next `<` or value. */
const TOKEN =
  // oxlint-disable-next-line no-control-regex -- VALUE
  /<!--(?!-?>)[^]*?--!?>|<(\/?[a-z][^\s/>\0]*)(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*>|\0|[^<\0]+/giy;
const WHITESPACE = /^[ \t\n\f\r]+$/;

/** The tags after which the parser is between the parts of a table. */
const ENTERS =
  /^(?:table|thead|tbody|tfoot|tr|colgroup|col|\/(?:thead|tbody|tfoot|tr|td|th|caption|colgroup))$/;
/** The tags that end a stretch between the parts of a table. */
const LEAVES =
  /^(?:thead|tbody|tfoot|tr|td|th|caption|colgroup|col|\/(?:table|thead|tbody|tfoot|tr|colgroup))$/;
/** The elements whose content is text, in which a tag is no tag. */
const TEXT_ONLY =
  /^(?:script|style|textarea|title|xmp|iframe|noembed|noframes|noscript|plaintext)$/;

/**
 * The ranges of `markup` that are whitespace between the parts of a table. None when a piece of the markup cannot
 * be read with certainty.
 *
 * Whitespace counts when a tag of a table is on both sides of it, or on one side with a value, a comment or the end
 * of the template on the other. A value there is a part of the table too: HTML allows nothing else in that
 * place. Between two values nothing is removed, since neither side says where it is.
 */
function findTableWhitespace(markup: string): Array<readonly [start: number, end: number]> {
  const found: Array<readonly [number, number]> = [];
  // Where the last tag or text leaves the parser. A template can start with a row, for a table elsewhere.
  let place: 'between-parts' | 'elsewhere' | 'start' = 'start';
  let isAfterTag = false;
  let blank: { end: number; start: number } | undefined;

  const keepOrRemove = (isRemovable: boolean): void => {
    if (blank !== undefined && isRemovable) found.push([blank.start, blank.end]);
    blank = undefined;
  };

  for (let at = 0; at < markup.length;) {
    TOKEN.lastIndex = at;
    const match = TOKEN.exec(markup);
    if (match === null) return [];
    const token = match[0];
    const tag = match[1]?.toLowerCase();
    const start = at;
    at = TOKEN.lastIndex;

    if (tag !== undefined) {
      const isInTable = place === 'between-parts' || (place === 'start' && !tag.startsWith('/'));
      keepOrRemove(isInTable && LEAVES.test(tag));
      place = ENTERS.test(tag) ? 'between-parts' : 'elsewhere';
      isAfterTag = true;
      if (TEXT_ONLY.test(tag)) {
        const length = markup.slice(at).search(new RegExp(`</${tag}[\\s/>]`, 'i'));
        if (length === -1) return [];
        at += length;
      }
    } else if (token === VALUE || token.startsWith('<!--')) {
      keepOrRemove(place === 'between-parts' && isAfterTag);
      isAfterTag = false;
    } else if (WHITESPACE.test(token)) {
      blank = { end: at, start };
    } else {
      place = 'elsewhere';
      isAfterTag = false;
    }
  }
  keepOrRemove(place === 'between-parts' && isAfterTag);
  return found;
}

/** The names under which `program` imports `html` from `@statebloom/view`. */
function importedHtml(program: ESTree.Program): Set<string> {
  const names = new Set<string>();
  for (const statement of program.body) {
    if (statement.type !== 'ImportDeclaration' || statement.source.value !== '@statebloom/view')
      continue;
    for (const specifier of statement.specifiers) {
      if (specifier.type !== 'ImportSpecifier') continue;
      const { imported, local } = specifier;
      if ((imported.type === 'Identifier' ? imported.name : imported.value) === 'html')
        names.add(local.name);
    }
  }
  return names;
}

/** The names that `node` itself declares, without those of the nodes in it. */
function declaredNames(node: ESTree.Node): string[] {
  switch (node.type) {
    case 'VariableDeclarator':
      return patternNames(node.id);
    case 'FunctionDeclaration':
    case 'FunctionExpression':
    case 'ArrowFunctionExpression':
      return [...(node.id ? [node.id] : []), ...node.params].flatMap(patternNames);
    case 'ClassDeclaration':
    case 'ClassExpression':
      return node.id ? [node.id.name] : [];
    case 'CatchClause':
      return node.param ? patternNames(node.param) : [];
    default:
      return [];
  }
}

/** The templates of `program` whose tag is the `html` of `@statebloom/view`. */
function htmlTemplates(program: ESTree.Program): ESTree.TemplateLiteral[] {
  const names = importedHtml(program);
  const templates: Array<readonly [name: string, template: ESTree.TemplateLiteral]> = [];
  const visit = (node: ESTree.Node): void => {
    // A name that the module declares a second time may be another function in some of its templates.
    for (const name of declaredNames(node)) names.delete(name);
    if (node.type === 'TaggedTemplateExpression' && node.tag.type === 'Identifier')
      templates.push([node.tag.name, node.quasi]);
    for (const value of Object.values(node)) {
      for (const child of Array.isArray(value) ? value : [value]) if (isNode(child)) visit(child);
    }
  };
  if (names.size > 0) visit(program);
  return templates.flatMap(([name, template]) => (names.has(name) ? [template] : []));
}

/**
 * `code`, the module `file`, without the whitespace between the parts of a table in its `html` templates, or `null`
 * when there is none to remove. The extension of `file` says which language the code is in.
 */
export function stripTableWhitespace(
  code: string,
  file: string
): { code: string; map: SourceMap } | null {
  // As `js`, the range of a template's text is the text alone, also in TypeScript.
  const { errors, program } = parseSync(file, code, { astType: 'js' });
  if (errors.length > 0) return null; // Vite reports them
  const output = new MagicString(code);
  for (const { quasis } of htmlTemplates(program)) {
    const texts = quasis.map(({ end, start }) => code.slice(start, end));
    // An escape can stand for any character, so the source does not show the markup.
    if (texts.some((text) => text.includes('\\'))) continue;
    let index = 0;
    let offset = 0;
    for (const [start, end] of findTableWhitespace(texts.join(VALUE))) {
      while (start >= offset + texts[index]!.length + 1) offset += texts[index++]!.length + 1;
      const shift = quasis[index]!.start - offset;
      output.remove(start + shift, end + shift);
    }
  }
  return output.hasChanged()
    ? { code: output.toString(), map: output.generateMap({ hires: 'boundary', source: file }) }
    : null;
}

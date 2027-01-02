import { describe, expect, it } from 'vitest';
import { stripTableWhitespace } from './table-whitespace.js';

const IMPORT = `import { html } from '@statebloom/view';\n`;

/** What is left of `markup`, the source text between the backticks of a template. */
function strip(markup: string): string {
  const source = `${IMPORT}export const t = (a: unknown, b: unknown) => html\`${markup}\`;`;
  const code = stripTableWhitespace(source, '/app/src/t.ts')?.code ?? source;
  return code.slice(code.indexOf('`') + 1, code.lastIndexOf('`'));
}

describe('stripTableWhitespace', () => {
  it.each([
    [
      'rows and cells',
      '\n <tr>\n <td>1</td>\n <td>2</td>\n </tr>\n',
      '<tr><td>1</td><td>2</td></tr>',
    ],
    [
      'the other parts',
      '<table> <caption>c</caption> <colgroup> <col> <col /> </colgroup> <THEAD> <tr> <th>h</th> </tr> </THEAD> </table>',
      '<table><caption>c</caption><colgroup><col><col /></colgroup><THEAD><tr><th>h</th></tr></THEAD></table>',
    ],
    [
      'the sides of a value between parts',
      '<tbody>\n ${a}\n <tr></tr> ${b} </tbody>',
      '<tbody>${a}<tr></tr>${b}</tbody>',
    ],
    ['a comment', '<tr> <!-- <b> --> <td></td></tr>', '<tr><!-- <b> --><td></td></tr>'],
    [
      'attributes with a value or a bracket',
      '<tr title="a > b" class=${a}> <td @click=${b}>1</td> </tr>',
      '<tr title="a > b" class=${a}><td @click=${b}>1</td></tr>',
    ],
  ])('removes the whitespace around %s', (_, markup, expected) => {
    expect(strip(markup)).toBe(expected);
  });

  it.each([
    ['inside a cell', '<td> <b>1</b> <b>2</b> </td>'],
    ['inside a caption', '<caption> <b>1</b> </caption>'],
    ['in a cell without an end tag', '<tr><td>${a} <td>${b} </tr>'],
    ['between two values', '<tr>${a} ${b}</tr>'],
    ['beside a table', '<b>1</b> <table></table> <b>2</b>'],
    ['between custom elements', '<sb-a>1</sb-a> <sb-a>2</sb-a>'],
    ['in a template without a table', ' ${a} '],
    ['of a no-break space', '<tr>\u00a0<td></td></tr>'],
    ['in a textarea', '<textarea><tr> <td> </tr></textarea>'],
    ['in an attribute', '<b title="<tr> <td>"></b>'],
    ['in a comment', '<!-- <tr> <td> -->'],
    ['in markup with an escape', String.raw`<tr\x3e <td></td></tr>`],
    ['in markup that cannot be read', '<${a}> <tr> <td></td></tr>'],
  ])('keeps whitespace %s', (_, markup) => {
    expect(strip(markup)).toBe(markup);
  });

  it('reads only the html of @statebloom/view, under any name', () => {
    const template = '`<tr> </tr>`';
    const run = (code: string) => stripTableWhitespace(code, '/app/src/t.ts')?.code ?? null;
    expect(run(`import { html as h } from '@statebloom/view';\nh${template};`)).toContain(
      'h`<tr></tr>`'
    );
    expect(run(`import { html } from './other';\nhtml${template};`)).toBeNull();
    expect(run(`${IMPORT}other${template};`)).toBeNull();
    expect(run(`${IMPORT}const f = (html: Tag) => html${template};`)).toBeNull();
  });

  it('reaches a template inside the value of another', () => {
    expect(strip('<tbody> ${a.map((r) => html`<tr> <td>${r}</td> </tr>`)} </tbody>')).toBe(
      '<tbody>${a.map((r) => html`<tr><td>${r}</td></tr>`)}</tbody>'
    );
  });

  it('leaves a module with a syntax error to Vite', () => {
    expect(stripTableWhitespace(`${IMPORT}html\`<tr> </tr>\`; (`, '/app/src/t.ts')).toBeNull();
  });
});

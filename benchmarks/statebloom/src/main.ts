// The StateBloom entry for js-framework-benchmark, keyed: the public API of `@statebloom/view`,
// written the way the docs and the StateBloom skill tell an application author to write a list. Two
// signals hold the state, one `defineView` renders it, `keyedRepeat` keeps each row's DOM with its
// data, and a change replaces the changed rows. Nothing here exists for the benchmark's sake: no
// event delegation, no direct DOM access, no per-row selection flag, no scheduling.
//
// The markup (ids, classes, the `<a>` elements without `href`, `aria-hidden`) and the words the
// labels are built from are fixed by js-framework-benchmark, whose tests compare them with its
// reference implementation: https://github.com/krausest/js-framework-benchmark, Copyright Stefan
// Krause and contributors, Apache License 2.0 (see NOTICE).
import { defineView, html, keyedRepeat, signal } from '@statebloom/view';

interface Row {
  readonly id: number;
  readonly label: string;
}

// prettier-ignore
const ADJECTIVES = ['pretty', 'large', 'big', 'small', 'tall', 'short', 'long', 'handsome', 'plain', 'quaint', 'clean', 'elegant', 'easy', 'angry', 'crazy', 'helpful', 'mushy', 'odd', 'unsightly', 'adorable', 'important', 'inexpensive', 'cheap', 'expensive', 'fancy'];
// prettier-ignore
const COLOURS = ['red', 'yellow', 'blue', 'green', 'pink', 'brown', 'purple', 'brown', 'white', 'black', 'orange'];
// prettier-ignore
const NOUNS = ['table', 'chair', 'house', 'bbq', 'desk', 'car', 'pony', 'cookie', 'sandwich', 'burger', 'pizza', 'mouse', 'keyboard'];

const pick = (words: readonly string[]) =>
  words[Math.round(Math.random() * 1000) % words.length] as string;

let nextId = 1;

const buildRows = (count: number): Row[] =>
  Array.from({ length: count }, () => ({
    id: nextId++,
    label: `${pick(ADJECTIVES)} ${pick(COLOURS)} ${pick(NOUNS)}`,
  }));

function swapRows(rows: readonly Row[]): readonly Row[] {
  const [second, last] = [rows[1], rows[998]];
  return second && last ? rows.with(1, last).with(998, second) : rows;
}

const button = (id: string, label: string, onClick: () => void) => html`
  <div class="col-sm-6 smallpad">
    <button type="button" class="btn btn-primary btn-block" id=${id} @click=${onClick}>
      ${label}
    </button>
  </div>
`;

export const RowBenchmark = defineView({
  tag: 'sb-row-benchmark',
  state: () => ({
    rows: signal<readonly Row[]>([]),
    selected: signal<number | undefined>(undefined),
  }),
  template: ({ rows, selected }) => {
    const replace = (next: readonly Row[]) => {
      rows.set(next);
      selected.set(undefined);
    };
    const update = () =>
      rows.set(
        rows().map((row, index) => (index % 10 === 0 ? { ...row, label: `${row.label} !!!` } : row))
      );
    return html`
      <div class="container">
        <div class="jumbotron">
          <div class="row">
            <div class="col-md-6">
              <h1>StateBloom keyed</h1>
            </div>
            <div class="col-md-6">
              <div class="row">
                ${button('run', 'Create 1,000 rows', () => replace(buildRows(1000)))}
                ${button('runlots', 'Create 10,000 rows', () => replace(buildRows(10_000)))}
                ${button('add', 'Append 1,000 rows', () =>
                  rows.set([...rows(), ...buildRows(1000)])
                )}
                ${button('update', 'Update every 10th row', update)}
                ${button('clear', 'Clear', () => replace([]))}
                ${button('swaprows', 'Swap Rows', () => rows.set(swapRows(rows())))}
              </div>
            </div>
          </div>
        </div>
        <table class="table table-hover table-striped test-data">
          <tbody>
            ${keyedRepeat(
              rows(),
              (row) => row.id,
              (row) => html`
                <tr class=${row.id === selected() ? 'danger' : ''}>
                  <td class="col-md-1">${row.id}</td>
                  <td class="col-md-4">
                    <a @click=${() => selected.set(row.id)}>${row.label}</a>
                  </td>
                  <td class="col-md-1">
                    <a @click=${() => rows.set(rows().filter(({ id }) => id !== row.id))}>
                      <span class="glyphicon glyphicon-remove" aria-hidden="true"></span>
                    </a>
                  </td>
                  <td class="col-md-6"></td>
                </tr>
              `
            )}
          </tbody>
        </table>
        <span class="preloadicon glyphicon glyphicon-remove" aria-hidden="true"></span>
      </div>
    `;
  },
});

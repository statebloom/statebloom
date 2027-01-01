// The count gate's third page: a list whose rows change one by one, with what changes in a row in signals that
// `watch()` binds. Selecting a row and changing every tenth one evaluate neither the template of the list
// nor that of a row. The comparison with other libraries does not use this form
// (benchmarks/README.md, "What runs").
import { defineView, html, keyedRepeat, type Signal, signal, watch } from '@statebloom/view';

interface Row {
  readonly id: number;
  readonly label: Signal<string>;
  readonly tone: Signal<string>;
}

const rows: readonly Row[] = Array.from({ length: 1000 }, (_, id) => ({
  id,
  label: signal(`Row ${id}`),
  tone: signal(''),
}));

defineView({
  tag: 'sb-watched-rows',
  state: () => ({ selected: signal<Row | undefined>(undefined) }),
  template: ({ selected }) => {
    const select = (row: Row) => {
      selected()?.tone.set('');
      row.tone.set('danger');
      selected.set(row);
    };
    const update = () => {
      for (const { id, label } of rows) if (id % 10 === 0) label.set(`${label()} !!!`);
    };
    return html`
      <button id="update" type="button" @click=${update}>Update every 10th row</button>
      <table>
        <tbody>
          ${keyedRepeat(
            rows,
            ({ id }) => id,
            (row) => html`
              <tr class=${watch(row.tone)}>
                <td>${row.id}</td>
                <td><a @click=${() => select(row)}>${watch(row.label)}</a></td>
              </tr>
            `
          )}
        </tbody>
      </table>
    `;
  },
});

document.querySelector('main')!.append(document.createElement('sb-watched-rows'));

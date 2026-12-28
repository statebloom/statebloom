// @vitest-environment happy-dom
//
// A table whose rows follow the font, in a DOM without layout, where an application tests its pages.
// happy-dom gives every element a box and answers `getComputedStyle(…).height` with the text that was
// written, so there is nothing to measure and nothing wrong with the length.
import { afterEach, expect, it, vi } from 'vitest';
import { capture } from './diagnostics.js';
import { defineTable, type TableElement } from './table-element.js';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

it('shows its rows, reports nothing, and takes the height once there is one', () => {
  defineTable();
  const table = document.createElement('sb-table') as TableElement<{ id: string }>;
  Object.assign(table, {
    caption: 'Tasks',
    columns: [{ cell: ({ id }: { id: string }) => id, header: 'Task', key: 'title' }],
    rowHeight: 'calc(1lh + 0.75rem)',
    rowId: ({ id }: { id: string }) => id,
    rows: Array.from({ length: 40 }, (_, index) => ({ id: `Task ${index}` })),
  });
  const events = capture();
  document.body.append(table);
  expect(events.events).toEqual([]);
  events.stop();
  const cells = [...table.querySelectorAll('[role="gridcell"]')].map(({ textContent }) =>
    textContent?.trim()
  );
  expect(cells.slice(0, 3)).toEqual(['Task 0', 'Task 1', 'Task 2']);

  const layer = table.querySelector<HTMLElement>('[data-rowindex]')!.parentElement!;
  expect(layer.style.top).toBe('36px');
  vi.spyOn(window, 'getComputedStyle').mockReturnValue({ height: '48px' } as CSSStyleDeclaration);
  table.querySelector('[role="grid"]')!.dispatchEvent(new Event('scroll'));
  expect(layer.style.top).toBe('48px');
});

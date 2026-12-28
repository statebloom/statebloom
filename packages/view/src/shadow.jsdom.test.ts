// @vitest-environment jsdom
//
// A view with a shadow root in jsdom, where an application may test it: jsdom has shadow roots and slots
// but no adopted stylesheets, so the styles are left out and nothing throws.
import { expect, it } from 'vitest';
import { defineView, html } from './index.js';
import { shadowRoot } from './shadow.js';

it('renders without its styles', () => {
  const View = defineView({
    tag: 'jsdom-panel',
    shadow: shadowRoot({ styles: 'p { color: red }' }),
    state: () => ({}),
    template: () =>
      html`<p>Text</p>
        <slot></slot>`,
  });
  const el = new View();
  const child = document.createElement('b');
  el.append(child);
  document.body.append(el);
  const root = el.shadowRoot!;
  expect('adoptedStyleSheets' in root).toBe(false);
  expect(root.querySelector('p')!.textContent).toBe('Text');
  expect(root.querySelector('slot')!.assignedElements()).toEqual([child]);
});

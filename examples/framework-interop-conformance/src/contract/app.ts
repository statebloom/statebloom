// The React components of the hydration test. The test renders them to HTML in Node and the page
// hydrates that HTML, as a server-rendered application does.
import { createElement, type ReactElement, useEffect, useState } from 'react';

/** `x-field` in both forms, inactive until its own root has hydrated. */
export function Fields({ name }: { readonly name: string }): ReactElement {
  const [hydrated, setHydrated] = useState(false);
  // oxlint-disable-next-line react/set-state-in-effect -- the effect is how React says that this root has hydrated
  useEffect(() => setHydrated(true), []);
  return createElement(
    'div',
    null,
    createElement(
      'x-field',
      { 'defer-hydration': !hydrated, hint: 'Help', id: `${name}-authored` },
      createElement('label', null, 'City ', createElement('input', { name: `${name}-city` }))
    ),
    createElement('x-field', {
      'defer-hydration': !hydrated,
      id: `${name}-rendered`,
      label: 'Street',
    }),
    createElement(
      'sb-button',
      { 'defer-hydration': !hydrated, id: `${name}-button`, tone: 'info' },
      createElement('button', { type: 'button' }, 'Save')
    )
  );
}

/** The ids of the two roots, and the `name` each gets. */
export const ROOTS = ['first', 'second'] as const;

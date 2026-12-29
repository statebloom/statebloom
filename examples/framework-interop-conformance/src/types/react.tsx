// What the React JSX types refuse. `tsc` fails here when a line stops being an error.
import type { ReactUiElements } from '@statebloom/ui/jsx/react';
import type {} from '@statebloom/view/jsx/react';

// The helper the docs show for a prefix of an application's own.
type Prefixed<Elements, P extends string> = {
  [Tag in keyof Elements as Tag extends `sb-${infer Name}` ? `${P}-${Name}` : never]: Elements[Tag];
};

declare module 'react' {
  namespace JSX {
    // oxlint-disable-next-line typescript/no-empty-object-type -- module augmentation
    interface IntrinsicElements extends Prefixed<ReactUiElements, 'acme'> {}
  }
}

export const prefixed = () => (
  <>
    <acme-input label="Name" onchange={(event) => event.currentTarget.value.toUpperCase()} />
    {/* @ts-expect-error -- a label is text */}
    <acme-input label={1} />
  </>
);

export const refused = () => (
  <>
    {/* @ts-expect-error -- no such option */}
    <sb-input lable="Name" />
    {/* @ts-expect-error -- a label is text */}
    <sb-input label={1} />
    {/* @ts-expect-error -- not one of the sizes */}
    <sb-avatar size="huge" />
    {/* @ts-expect-error -- the event carries a page number */}
    <sb-pagination onpage-change={(event) => event.detail.pageNumber} />
    {/* @ts-expect-error -- no such option */}
    <sb-table captoin="Tasks" />
    {/* @ts-expect-error -- an open state is a boolean */}
    <sb-overlay open="yes" />
  </>
);

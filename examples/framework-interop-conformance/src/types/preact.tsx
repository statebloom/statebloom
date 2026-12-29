/** @jsxImportSource preact */
// What the Preact JSX types refuse. `tsc` fails here when a line stops being an error.
import type {} from '@statebloom/ui/jsx/preact';
import type {} from '@statebloom/view/jsx/preact';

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

export const accepted = () => (
  <sb-input
    defaultValue="Maya"
    label="Name"
    onchange={(event) => event.currentTarget.value.toUpperCase()}
    ref={(element) => element?.focus()}
  />
);

/** @jsxImportSource solid-js */
// What the Solid JSX types refuse. `tsc` fails here when a line stops being an error.
import type {} from '@statebloom/ui/jsx/solid';
import type {} from '@statebloom/view/jsx/solid';

export const refused = () => (
  <>
    {/* @ts-expect-error -- no such option */}
    <sb-input lable="Name" />
    {/* @ts-expect-error -- a label is text */}
    <sb-input label={1} />
    {/* @ts-expect-error -- not one of the sizes */}
    <sb-avatar size="huge" />
    {/* @ts-expect-error -- the event carries a page number */}
    <sb-pagination on:page-change={(event) => event.detail.pageNumber} />
    {/* @ts-expect-error -- Solid would write a `defaultvalue` property */}
    <sb-input defaultValue="Maya" />
    {/* @ts-expect-error -- an open state is a boolean */}
    <sb-overlay open="yes" />
  </>
);

export const accepted = () => (
  <sb-table caption="Tasks" on:row-activate={(event) => event.detail} row-height={36} />
);

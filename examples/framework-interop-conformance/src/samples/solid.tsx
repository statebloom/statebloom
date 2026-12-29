/** @jsxImportSource solid-js */
// The samples of the "Coming from Solid" page, compiled with Solid's own JSX compiler. The page reads
// the marked blocks, and samples.test.ts runs them.
import type {} from '@statebloom/ui/jsx/solid';
import type {} from '@statebloom/view/jsx/solid';
import { createSignal, onMount } from 'solid-js';

interface Props {
  readonly save: (name: string) => void;
  readonly user: { readonly name: string };
}

// docgen-example:start form
export function ProfileForm(props: Props) {
  const [query, setQuery] = createSignal('');
  const [page, setPage] = createSignal(1);
  return (
    <form>
      <sb-input
        label="Name"
        name="name"
        on:change={(event) => props.save(event.currentTarget.value)}
        prop:defaultValue={props.user.name}
      />
      <sb-input
        label="Search"
        on:input={(event) => setQuery(event.currentTarget.value)}
        value={query()}
      />
      <button onClick={() => setQuery('')} type="button">
        Clear
      </button>
      <sb-pagination
        on:page-change={(event) => setPage(event.detail.page)}
        page={page()}
        page-count={8}
      />
      <output>Page {page()}</output>
    </form>
  );
}
// docgen-example:end form

// docgen-example:start hydration
export function EmailField() {
  const [mounted, setMounted] = createSignal(false);
  onMount(() => setMounted(true));
  return (
    <sb-input attr:defer-hydration={mounted() ? undefined : ''}>
      <label>
        Email <input name="email" type="email" />
      </label>
    </sb-input>
  );
}
// docgen-example:end hydration

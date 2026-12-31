// The samples of the "Coming from React" page and of the `@statebloom/ui` README. The page reads the
// marked blocks, and samples.test.ts runs them.
/* oxlint-disable react/set-state-in-effect -- the effect is how React says the component has hydrated */
import type {} from '@statebloom/ui/jsx/react';
import type {} from '@statebloom/view/jsx/react';
import { useEffect, useState } from 'react';

interface Props {
  readonly save: (name: string) => void;
  readonly user: { readonly name: string };
}

// docgen-example:start form
export function ProfileForm({ user, save }: Props) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  return (
    <form>
      <sb-input
        defaultValue={user.name}
        label="Name"
        name="name"
        onchange={(event) => save(event.currentTarget.value)}
      />
      <sb-input
        label="Search"
        oninput={(event) => setQuery(event.currentTarget.value)}
        value={query}
      />
      <button onClick={() => setQuery('')} type="button">
        Clear
      </button>
      <sb-pagination
        onpage-change={(event) => setPage(event.detail.page)}
        page={page}
        page-count={8}
      />
      <output>Page {page}</output>
    </form>
  );
}
// docgen-example:end form

// docgen-example:start hydration
export function EmailField() {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  return (
    <sb-input defer-hydration={!hydrated}>
      <label>
        Email <input name="email" type="email" />
      </label>
    </sb-input>
  );
}
// docgen-example:end hydration

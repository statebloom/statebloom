/** @jsxImportSource preact */
// The Preact sample of the StateBloom skill (packages/view/skills/statebloom/SKILL.md, stamped by
// scripts/gen-statebloom-how-do-i.mjs), and samples.test.ts runs it.
import type {} from '@statebloom/ui/jsx/preact';
import type {} from '@statebloom/view/jsx/preact';
import { useState } from 'preact/hooks';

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

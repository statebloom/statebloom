'use client';

/* oxlint-disable react/set-state-in-effect -- the effect is how React says the component has hydrated */
import { defineButton, defineInput, definePagination } from '@statebloom/ui';
import { useEffect, useState } from 'react';

// Runs on the server too, while Next prerenders the page: the module has to load there.
defineButton();
defineInput();
definePagination();

export function Elements() {
  const [hydrated, setHydrated] = useState(false);
  const [sent, setSent] = useState(0);
  const [saved, setSaved] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => setHydrated(true), []);
  const defer = hydrated ? undefined : '';
  return (
    <main data-hydrated={hydrated || undefined}>
      <sb-input data-server="kept" defer-hydration={defer} hint="We never share it">
        <label>
          Email{' '}
          <input name="email" onChange={(event) => setSaved(event.target.value)} type="email" />
        </label>
      </sb-input>
      <sb-button data-server="kept" defer-hydration={defer}>
        <button onClick={() => setSent(sent + 1)} type="button">
          {sent === 0 ? 'Send' : `Sent ${sent}`}
        </button>
      </sb-button>
      <sb-pagination
        defer-hydration={defer}
        onpage-change={(event) => setPage(event.detail.page)}
        page={page}
        page-count="3"
      />
      <output>
        {saved} page {page}
      </output>
    </main>
  );
}

# react-kernel-demo

A React 19 app embedding one StateBloom element whose state flows through the **kernel** data layer:
an optimistic overlay over `createLocalStore`'s intent log, a server reject, and time-travel. The
interoperability is incidental here; the data layer is the subject.

A reject reverts the checkbox and is listed by `rejectNotice` from `@statebloom/ui` in plain words
("Marking 'Write the docs' as done was not saved."), never by its audit label. Every reject stays
listed until the user chooses: Retry writes the same change again, which makes it pending for the
fake server once more, and then acknowledges the reject; Discard acknowledges it. A new reject is
announced politely, and focus returns to the checkbox once the last one is resolved. `syncStatus`
shows how many writes wait for the fake server. The demo is never offline: its server is in the page.

Two React-touching example packages exist, and they answer two different questions:

- **`examples/framework-interop-conformance`**: does the ownership contract _hold_ under each host
  framework's own reconciliation? This is the canonical interoperability story: one shared
  specification, 18 cases, eight hosts (plain DOM, React, Vue, Svelte, Solid, Angular, Lit, Preact), two legs
  (happy-dom on every push, real browsers on demand via `pnpm check:framework-interop-conformance`).
- **this package**: what does a StateBloom element look like when its state lives in the kernel
  rather than inside the element?

These two private example workspaces are the only ones that use React, and
`scripts/framework-dependency-containment.test.ts` checks that they are the only ones.

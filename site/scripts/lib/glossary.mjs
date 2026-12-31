// glossary.mjs: the entries of the glossary page (src/pages/glossary.astro), stated once.
//
// An entry has a stable `id`, which is the anchor of its entry on the page (`/glossary/#<id>`); the
// hand-written pages link a term's first use there, so an id is never renamed without changing
// those links (`grep -rn 'glossary/#' src/pages`). `definition` is one or two sentences of plain
// text, with `code` in backticks. `see` names the page that teaches the term: a `path` on this site
// (with an optional `#anchor`), or a `repoPath` of the repository for a term no site page teaches.
//
// site/scripts/lib/link-check.mjs resolves every `see` against src/pages (and the repository), so
// the build fails, naming the entry, when a page or anchor it links is gone.
//
// Definitions are taken from the pages that teach each term and from the code they describe;
// none is written fresh. `see` is where to check one.

import { PUBLIC_REPO } from './public-repo.mjs';

/**
 * @typedef {object} GlossaryEntry
 * @property {string} id          anchor on the glossary page; lowercase letters, digits and hyphens
 * @property {string} term        the term as the docs write it
 * @property {string} definition  one or two sentences; `code` in backticks
 * @property {{ title: string, path?: string, repoPath?: string }} see  the page that teaches it
 */

/** @type {GlossaryEntry[]} */
export const GLOSSARY = [
  {
    id: 'computed',
    term: 'computed',
    definition:
      'A value derived from other signals. `computed(() => …)` runs again only when a signal it read has changed, and only on the next read after that.',
    see: { title: 'Signals: computed values', path: '/signals/#computed' },
  },
  {
    id: 'content-projection',
    term: 'content projection',
    definition:
      "The children an author writes between an element's tags, available to its template as `inputs.content`. The nodes are captured once when the element first connects and moved into the template without cloning; later changes to the children are not observed. In a component with a shadow root the children stay in place and a `<slot>` shows them.",
    see: { title: 'Content & Slots', path: '/content-projection/#not-reactive' },
  },
  {
    id: 'controller',
    term: 'controller',
    definition:
      'A small class attached to a host element with `host.addController(this)`. It acquires and releases resources in `hostConnected` and `hostDisconnected`, and can hook the render cycle with `hostUpdate` and `hostUpdated`. The member names are Lit\'s, so a Lit `ReactiveController` works with a StateBloom host.',
    see: { title: 'Lifecycle and controllers', path: '/controllers/' },
  },
  {
    id: 'effect',
    term: 'effect',
    definition:
      'A function that runs once immediately, tracks the signals it reads and runs again when any of them changes. A function the body returns is its cleanup: it runs before the next run and when the effect is disposed. A component disposes the effects its `state()` created when it is removed.',
    see: { title: 'Signals: effects and cleanup', path: '/signals/#effects' },
  },
  {
    id: 'eject',
    term: 'eject',
    definition:
      "Leaving `defineView` for a hand-written `HTMLElement` subclass that you own line by line, one component at a time. It keeps StateBloom's signals and templates, and the result is still a standard custom element.",
    see: { title: 'Tutorial: Stage 2 to Stage 3, the eject', path: '/tutorial/#stage-2--stage-3-the-eject' },
  },
  {
    id: 'from-object',
    term: '`fromObject`',
    definition:
      'Turns a plain object into a set of signals, one per key, for local view state in a `state()` factory. It is one level deep and never persisted or synced; data that must be shared or durable belongs in the kernel.',
    see: { title: 'Signals: several fields with `fromObject`', path: '/signals/#from-object' },
  },
  {
    id: 'grid',
    term: 'grid',
    definition:
      "The layer the virtual list and the table share, and the ARIA role (`grid`) both have. `GridKeymap` and `GridMessages` belong to it; it is not an element.",
    see: { title: 'The @statebloom/view README', repoPath: 'packages/view/README.md' },
  },

  {
    id: 'intent',
    term: 'intent',
    definition:
      "A write that `@statebloom/store` records in its log before the server has answered. Each intent carries the `expectedRevision` of the row it was computed against, shows on top of the server's row while it waits, and is then confirmed, rejected or surfaced as a conflict.",
    see: { title: 'Data store: write and read', path: '/data-store/#write' },
  },
  {
    id: 'island',
    term: 'island',
    definition:
      'A StateBloom element, or a few of them, embedded in a page that static HTML or another framework owns. The element upgrades itself when its module loads, with no hydration step or renderer adapter, and neither side takes over the other.',
    see: { title: 'Coming from React: zero-hydration islands', path: '/coming-from-react/#no-ssr' },
  },
  {
    id: 'kernel',
    term: 'kernel',
    definition:
      "The generic data layer of an application, in `@statebloom/store` with its core, observe and boundaries packages: a local store, projections, an intent log and sync. State that never leaves one component does not need it; use signals or `fromObject`.",
    see: { title: 'Data store', path: '/data-store/' },
  },
  {
    id: 'light-dom',
    term: 'light DOM',
    definition:
      "Rendering into the element itself, with no shadow root. The page's CSS, `querySelector` and the accessibility tree all see the rendered markup, and a native `<slot>` does nothing there. `defineView` components render this way unless they have the `shadow` option.",
    see: { title: 'Content & Slots: where is my `<slot>`?', path: '/content-projection/#light-dom' },
  },
  {
    id: 'mount-host',
    term: '`MountHost`',
    definition:
      'A headless host for controllers. It fans connect, update and disconnect out to the controllers attached to it and never creates or removes DOM, so it gives behavior to markup you already own and lets a test drive a controller without an element.',
    see: { title: 'Content & Slots: behavior enhancement', path: '/content-projection/#profile-3' },
  },
  {
    id: 'mount-star',
    term: '`mount*`',
    definition:
      'Functions shaped `mount*(container, …) => Dispose` that put a hand-written element into a container and return a function that removes it. They belong to the eject path, where an element takes its inputs through one typed options object; `@statebloom/view` exports none, and new components use `defineView`.',
    see: { title: 'Tutorial: Stage 2 to Stage 3, the eject', path: '/tutorial/#stage-2--stage-3-the-eject' },
  },
  {
    id: 'ownership-profile',
    term: 'ownership profile',
    definition:
      'One of four answers to which side writes a given DOM region: a self-rendering view, a content-projecting view, behavior attached to markup you own, or an encapsulated shadow-DOM element. `defineView` covers the first two, and the last with its `shadow` option.',
    see: { title: 'Content & Slots: choosing an ownership profile', path: '/content-projection/#ownership-profiles' },
  },
  {
    id: 'projection',
    term: 'projection',
    definition:
      "The current value of one entity in the local store: the server's row with the pending intents applied on top, read with `store.project(id)`. A `computed`, `effect` or template that reads it runs again after each write. For children placed in a template, see content projection.",
    see: { title: 'Data store: write and read', path: '/data-store/#write' },
  },
  {
    id: 'props-and-properties',
    term: 'props and properties',
    definition:
      "The two input channels of `defineView`. `props` are reflected HTML attributes, limited to strings, numbers and booleans. `properties` take objects, arrays, callbacks and renderable content, assigned as DOM properties and never written to an attribute.",
    see: { title: 'Defining components: attributes and properties', path: '/defining-components/#inputs' },
  },
  {
    id: 'table',
    term: '`table`',
    definition:
      '`sb-table`, the element with a row per record, sortable headers and query-driven rows, built on the virtual list. `createTable` is its imperative form.',
    see: { title: 'The @statebloom/view README', repoPath: 'packages/view/README.md' },
  },

  {
    id: 'signal',
    term: 'signal',
    definition:
      'A writable reactive cell. `signal(initial)` returns a function: calling it reads the value, and `.set(next)` writes it. A `computed`, `effect` or template that read the signal runs again when it changes.',
    see: { title: 'Signals', path: '/signals/#signals' },
  },
  {
    id: 'virtual-list',
    term: 'virtual list',
    definition:
      '`sb-virtual-list`, the element that renders only the rows in view of a long list. `virtualList()` places it in a template and `createVirtualList` mounts it on a container.',
    see: { title: 'The @statebloom/view README', repoPath: 'packages/view/README.md' },
  },
];

/**
 * Where a `see` link goes: its site path, or the repository file on `main`.
 * @param {GlossaryEntry['see']} see
 */
export const seeHref = ({ path, repoPath }) => path ?? `${PUBLIC_REPO}/blob/main/${repoPath}`;

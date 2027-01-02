// nav.mjs: the docs site's sidebar, in reading order. This is the one place that lists pages.
//
// To add a page, add one line to the group it belongs in: `{ href: '/slug/', title: 'Title' }`. The
// sidebar, the previous/next links at the foot of every page and the build check
// (scripts/lib/docs-nav.mjs, run by `astro build` from astro.config.mjs) all read this list, so
// nothing else changes. The Components groups are the exception: they are generated from the
// gallery's sections (scripts/lib/component-pages.mjs), one page per section, so a new section needs
// no line here. Put a page under another page, as the token reference sits under Theming &
// Tokens, by adding it to that page's `children`. `href` is the route with both slashes, and the
// page's source is `src/pages/<slug>.astro` (or `.md`).
//
// The build fails when a page under src/pages/ is not listed here, and when an entry here has no
// page. src/pages/api/** (generated, one page per package and per @statebloom/view subpath) is the
// exception: those pages are not listed one by one; the sidebar marks "API Reference" as the
// current section for every route under `SECTIONS` below. The component pages
// (src/pages/components/<id>.md, from `npm run gen:components`) are listed, through the generated
// entries, so the build fails when one is missing or left over. The conformance pages
// (src/pages/conformance/<id>.md, from `npm run gen:conformance`) are not: their index is, and each
// component page links to its own.

import { componentNavGroups, loadComponentSections } from '../scripts/lib/component-pages.mjs';

/** @typedef {{ href: string, title: string, children?: NavPage[] }} NavPage */
/** @typedef {{ group: string, pages: NavPage[] }} NavGroup */

const { groups: componentGroups, sections: componentSections } = loadComponentSections();

/** @type {NavGroup[]} */
export const NAV = [
  {
    group: 'Start',
    pages: [
      { href: '/', title: 'What is StateBloom' },
      { href: '/getting-started/', title: 'Getting Started' },
      { href: '/tutorial/', title: 'Tutorial' },
      { href: '/how-do-i/', title: 'How do I…?' },
      {
        href: '/agents/',
        title: 'For coding agents',
        children: [{ href: '/agent-tools/', title: 'Tools for agents' }],
      },
    ],
  },
  {
    group: 'Concepts',
    pages: [
      { href: '/concepts/', title: 'Overview' },
      { href: '/signals/', title: 'Signals, computed values and effects' },
      { href: '/templates/', title: 'Templates' },
      { href: '/defining-components/', title: 'Defining components' },
      { href: '/composition/', title: 'Composition and context' },
      { href: '/controllers/', title: 'Lifecycle and controllers' },
      { href: '/forms/', title: 'Forms' },
      { href: '/async-resources/', title: 'Async resources' },
    ],
  },
  {
    group: 'Guides',
    pages: [
      { href: '/data-store/', title: 'Data store' },
      { href: '/routing/', title: 'Routing' },
      { href: '/testing/', title: 'Testing components' },
      {
        href: '/accessibility/',
        title: 'Accessible Components',
        children: [
          { href: '/accessibility-testing/', title: 'Testing accessibility' },
          { href: '/conformance/', title: 'Conformance of the components' },
          { href: '/announcements/', title: 'Announcements, toasts and focus' },
        ],
      },
      { href: '/shortcuts/', title: 'Keyboard shortcuts' },
      { href: '/translation/', title: 'Translating built-in text' },
      { href: '/tools/', title: 'Hot reloading and devtools' },
      { href: '/no-build/', title: 'Without a build step' },
      {
        href: '/content-projection/',
        title: 'Content & Slots',
        children: [{ href: '/shadow-root/', title: 'Shadow root and slots' }],
      },
      { href: '/layout/', title: 'Layout and text' },
      { href: '/recipes/', title: 'Recipes and left-out components' },
      {
        href: '/theming/',
        title: 'Theming & Tokens',
        children: [
          { href: '/brand-to-app/', title: 'From a brand to an app' },
          { href: '/brand-theme/', title: 'A theme from your brand' },
          { href: '/tokens/', title: 'Token reference' },
          { href: '/token-swatches/', title: 'Token swatches' },
        ],
      },
      {
        href: '/overrides/',
        title: 'Overrides',
        children: [{ href: '/override-contract/', title: 'Override contract' }],
      },
    ],
  },
  {
    group: 'Coming from',
    pages: [
      { href: '/coming-from-react/', title: 'Coming from React' },
      { href: '/coming-from-vue/', title: 'Coming from Vue' },
      { href: '/coming-from-svelte/', title: 'Coming from Svelte' },
      { href: '/coming-from-angular/', title: 'Coming from Angular' },
      { href: '/coming-from-solid/', title: 'Coming from Solid' },
      { href: '/context/', title: "Where's context?" },
      { href: '/comparison/', title: 'Comparisons' },
    ],
  },
  ...componentNavGroups(componentSections, componentGroups),
  {
    group: 'Reference',
    pages: [
      { href: '/api-reference/', title: 'API Reference' },
      { href: '/diagnostics/', title: 'Diagnostics' },
      { href: '/glossary/', title: 'Glossary' },
      { href: '/security/', title: 'Security model' },
      { href: '/sync-policy/', title: 'Sync Policy' },
      { href: '/editor-support/', title: 'Editor Support' },
      { href: '/all-pages/', title: 'All pages' },
    ],
  },
];

/**
 * Routes that have many generated pages and no entry of their own: a page whose path starts with
 * `prefix` shows the sidebar with the page at `section` marked as the current section.
 * @type {Array<{ prefix: string, section: string }>}
 */
export const SECTIONS = [
  { prefix: '/api/', section: '/api-reference/' },
  { prefix: '/conformance/', section: '/conformance/' },
];

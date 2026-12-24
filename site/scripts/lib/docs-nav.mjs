// docs-nav.mjs: what the docs layout and the build check derive from the sidebar data in
// src/nav.mjs. Pure functions; astro.config.mjs runs `checkNavCoversPages` once per build, and
// src/layouts/DocsLayout.astro calls the rest per page.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

/** Every page of `nav`, parent before its children, in sidebar order. */
export function flattenNav(nav) {
  const pages = [];
  const visit = (page, group) => {
    pages.push({ ...page, group });
    for (const child of page.children ?? []) visit(child, group);
  };
  for (const { group, pages: groupPages } of nav) for (const page of groupPages) visit(page, group);
  return pages;
}

/** `path` with a trailing slash, so `/theming` and `/theming/` match the same entry. */
export const withSlash = (path) => (path.endsWith('/') ? path : `${path}/`);

/**
 * Where `pathname` sits in the sidebar: `current` is the entry whose `href` is the path (it gets
 * `aria-current="page"`), `section` is the entry of a route listed in `sections` that the path is
 * under (it gets `aria-current="true"`), and `page` is whichever of the two applies. The previous
 * and next links come from `current` only.
 */
export function locate(nav, sections, pathname) {
  const path = withSlash(pathname);
  const pages = flattenNav(nav);
  const index = pages.findIndex((page) => page.href === path);
  if (index >= 0) {
    return { current: pages[index], section: null, previous: pages[index - 1] ?? null, next: pages[index + 1] ?? null };
  }
  const section = sections.find((entry) => path.startsWith(entry.prefix));
  const sectionPage = section ? pages.find((page) => page.href === section.section) : undefined;
  return { current: null, section: sectionPage ?? null, previous: null, next: null };
}

/**
 * The routes of the files under `src/pages/`, given their paths relative to it (POSIX separators).
 * `api/**`, `404` and the pages under the conformance index are not pages to list. A file whose name
 * has a `[` is a dynamic route and is skipped; there is none today.
 */
export function pageRoutes(files) {
  const routes = [];
  for (const file of files) {
    if (!/\.(astro|md|mdx)$/.test(file) || file.includes('[')) continue;
    const slug = file.replace(/\.(astro|md|mdx)$/, '').replace(/(^|\/)index$/, '');
    if (slug === '404' || slug === 'api' || /^(?:api|conformance)\//.test(slug)) continue;
    routes.push(slug === '' ? '/' : `/${slug}/`);
  }
  return routes;
}

/**
 * Problems between the pages under `src/pages/` (`files`, relative to it) and the sidebar data, as
 * messages: a page that no entry lists, an entry no page backs, and a route listed twice.
 */
export function navProblems(nav, files) {
  const routes = new Set(pageRoutes(files));
  const hrefs = flattenNav(nav).map((page) => page.href);
  const problems = [];
  for (const route of [...routes].sort()) {
    if (!hrefs.includes(route)) problems.push(`${route} has a page under src/pages/ but is not in src/nav.mjs.`);
  }
  for (const href of hrefs) {
    if (!routes.has(href)) problems.push(`${href} is in src/nav.mjs but has no page under src/pages/.`);
  }
  for (const href of new Set(hrefs)) {
    if (hrefs.indexOf(href) !== hrefs.lastIndexOf(href)) problems.push(`${href} is in src/nav.mjs more than once.`);
  }
  return problems;
}

/** Every file under `dir`, recursively, relative to it. */
export function listFiles(dir, prefix = '') {
  return readdirSync(join(dir, prefix), { withFileTypes: true }).flatMap((entry) => {
    const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    return entry.isDirectory() ? listFiles(dir, relative) : [relative];
  });
}

/**
 * Throws when `src/pages/` (`pagesDir`) and `nav` disagree. The generated pages (tutorial, tokens,
 * override-contract, components/<id>, conformance) exist only after `npm run gen:api`, `npm run
 * gen:designer-docs`, `npm run gen:components` and `npm run gen:conformance`, which `pnpm build:site`
 * runs first. The component pages are checked like any other: their sidebar entries come from the same
 * gallery sections the generator writes pages for (scripts/lib/component-pages.mjs), so a page left
 * over from a removed section, or an entry for a page that was not generated, fails here.
 */
export function checkNavCoversPages(nav, pagesDir) {
  const problems = navProblems(nav, listFiles(pagesDir));
  if (problems.length > 0) {
    throw new Error(
      `The docs sidebar (site/src/nav.mjs) and site/src/pages/ disagree:\n  - ${problems.join('\n  - ')}\n` +
        'Add the page to site/src/nav.mjs, or remove the entry. If a generated page is the one missing, run the gen:* steps in site/README.md first.'
    );
  }
}

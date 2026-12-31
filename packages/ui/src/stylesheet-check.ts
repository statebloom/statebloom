// Dev-only diagnostic: the components are on the page and their stylesheet is not, so they show as bare
// controls. SB415, once per page.
//
// It adds one hidden element with a probe class of this package and one of `@statebloom/view`, and reads the custom
// property that each sets. `styles.css` has both rules. A Tailwind build has them when `variants.css` declares the
// `sb` variant and an `@source` line names the package. `variants.css` leaves a property on the root, which tells
// a missing `variants.css` from a missing `@source`.
//
// Only a rendering engine can tell, so the check says nothing in happy-dom and jsdom. An application with styles of
// its own switches it off with `:root { --sb-styles: own }`.
//
// `stylesheet-check-gate.ts` reaches this module only in a bare `process.env.NODE_ENV !== 'production'` branch, so
// a production bundle drops it (`stylesheet-check.browser.test.ts`).

const DOCS = 'https://docs.statebloom.dev/diagnostics/#missing-stylesheet';
/** Also what a Tailwind build finds in this file. */
const UI_PROBE = 'sb:[--sb-styles-ui:1]';
/** That of `@statebloom/view`, in pieces: written whole here, the `@source` line of this package would do for both. */
const VIEW_PROBE = UI_PROBE.replace('ui', 'view');
/** A sheet that a script adds may come after the `load` event. */
const RETRY_MS = 300;

let state: 'idle' | 'waiting' | 'done' = 'idle';

/** Look at the page once it has loaded. Called whenever a component computes its classes. */
export function checkStylesheet(): void {
  if (state !== 'idle' || typeof document === 'undefined') return;
  state = 'waiting';
  if (document.readyState === 'complete') setTimeout(look);
  else window.addEventListener('load', () => setTimeout(look), { once: true });
}

function look(): void {
  // The classes may have been computed for an element that is not in the page yet.
  if (document.querySelector('[class*="sb:"]') === null) {
    state = 'idle';
    return;
  }
  state = 'done';
  if (findProblem() === undefined) return;
  setTimeout(() => {
    const problem = findProblem();
    if (problem !== undefined) console.warn(`[SB415] ${problem} See: ${DOCS}.`);
  }, RETRY_MS);
}

/** What is missing, and the lines to add; `undefined` when all is there or nobody can tell. */
function findProblem(): string | undefined {
  const probe = document.createElement('div');
  probe.className = `${UI_PROBE} ${VIEW_PROBE}`;
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = 'position: absolute; inline-size: 1px; block-size: 1px; visibility: hidden';
  document.body.append(probe);
  const rendered = probe.offsetWidth > 0;
  const own = getComputedStyle(probe);
  const root = getComputedStyle(document.documentElement);
  const has = (style: CSSStyleDeclaration, name: string): boolean =>
    style.getPropertyValue(name).trim() !== '';
  const ui = has(own, '--sb-styles-ui');
  const view = has(own, '--sb-styles-view');
  const variants = has(root, '--sb-variants');
  const ownStyles = root.getPropertyValue('--sb-styles').trim() === 'own';
  // Tailwind's reset gives every page these two.
  const tailwind = has(root, '--default-font-family') || has(root, '--font-sans');
  probe.remove();

  if (!rendered || ownStyles || (ui && view)) return undefined;
  const sources = [
    ...(ui ? [] : ["@source '../node_modules/@statebloom/ui/dist';"]),
    ...(view ? [] : ["@source '../node_modules/@statebloom/view/dist';"]),
  ].join(' ');
  if (variants) {
    return (
      `The Tailwind build of this page does not read ${ui ? '@statebloom/view' : view ? '@statebloom/ui' : '@statebloom/ui and @statebloom/view'}, ` +
      `so StateBloom components are not styled. Add to its CSS file, with the path from that file: ${sources}`
    );
  }
  if (tailwind) {
    return (
      'The Tailwind build of this page does not have @statebloom/ui/variants.css, so StateBloom components are ' +
      `not styled. Add to its CSS file, after Tailwind: @import '@statebloom/ui/variants.css'; The file also needs ${sources}`
    );
  }
  return (
    'No stylesheet of StateBloom is on this page, so its components are not styled. Without Tailwind, load ' +
    "@statebloom/ui/styles.css: import '@statebloom/ui/styles.css'; or a <link>. In a Tailwind CSS file, add " +
    `@import '@statebloom/ui/variants.css'; ${sources} With styles of your own, set :root { --sb-styles: own }.`
  );
}

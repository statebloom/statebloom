// The Bypass Blocks primitive (WCAG 2.2 SC 2.4.1): a "Skip to content" link, visible on focus, for
// sighted keyboard users, who have no landmark navigation.
//
// Shape: a plain factory returning a real `HTMLAnchorElement`, not a lit-html template, so it
// composes into a raw-DOM shell and a lit-html tree alike (the shape of `announcer.ts`).
//
// Styling: visually hidden until focused (`visuallyHiddenClass({ focusable: true })`), then `fixed`
// at `z-toast` so it overlays sticky chrome instead of pushing it down, with the same focus ring as
// every other StateBloom control.
//
// Landmark requirement (read before wiring this into a host). This primitive does not make its
// target focusable. Most browsers do not move focus to a `href="#id"` target unless it is in the tab
// order or has `tabindex="-1"`, so the consumer must give its landmark a permanent `tabindex="-1"`.
// `skip-link.test.ts` covers the contract this module guarantees: focus, not merely scroll. A target
// without a `tabindex` gets one for as long as it holds focus.
//
// Router interaction (see `transition.ts`'s header). Activating the link moves focus with one
// synchronous `Element.focus()` call below and prevents the browser's fragment navigation; it never
// calls a `RouterNavigator.navigate()`. The fragment navigation is never the fallback: under a
// `<base href>`, `#id` resolves against the base and would load another page.
//
// Rationale and trade-offs: packages/view/DESIGN.md, `skip-link.ts`.
import { safeUrl } from './safe-url.js';
import { focusTransiently } from './transient-focus.js';
import { visuallyHiddenClass } from './visually-hidden.js';

/** The focus-indicator utilities every other StateBloom control uses (button/checkbox/switch/
 * date-picker), so a skip link has the same focus indicator. */
const FOCUS_RING_CLASS =
  'focus-visible:outline-hidden focus-visible:ring-focus focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface';

/** Options for {@link skipLink}. */
export interface SkipLinkOptions {
  /** An additional class string appended last, so a consumer override composes on top. */
  class?: string;
  /** The fragment identifier of the target landmark, e.g. `'#main-content'`. Must start with `#`. A
   * URL that `safeUrl()` refuses gives an anchor that is not a link: see {@link skipLink}. */
  href: string;
  /** Visible (once focused) link text, e.g. `'Skip to content'`. Caller-supplied: this module has no
   * i18n table of its own; it is the generic layer of `design_system_authoring.md`'s two-layer
   * split, and the application supplies its own copy. */
  label: string;
}

/**
 * Build the Bypass Blocks skip link: an `<a>` hidden until it receives focus
 * (`visuallyHiddenClass({ focusable: true })`), then rendered as a `fixed`, `z-toast` overlay so its
 * appearance never shifts layout. Activating it (a `click`; Enter on a focused `<a>` synthesizes
 * one) moves focus directly into the fragment target via `Element.focus()`, rather than relying on
 * inconsistent cross-browser "focus the scroll-to fragment" behavior, and calls `preventDefault()` so
 * the browser's own fragment navigation never runs alongside it. A target that does not take focus is
 * scrolled to and given `tabindex="-1"` until it loses focus.
 * When the target does not exist in the document at activation time, the handler does nothing (no
 * throw, no `preventDefault()`).
 *
 * An `href` that could run script (`javascript:`, `vbscript:` or `data:`; see `safeUrl`) is not
 * written. The returned `<a>` then has the label but no `href` and no click handler, which makes
 * it plain text. Tab passes it by, so it stays visually hidden.
 *
 * The caller owns two things this module does not: making the target itself focusable (see the
 * module header's "Landmark requirement"), and placing the returned node as the first tabbable
 * element in the document. This module only builds the link and its activation behavior.
 */
export function skipLink(options: SkipLinkOptions): HTMLAnchorElement {
  const { label, class: extra } = options;
  const href = safeUrl(options.href);
  const link = document.createElement('a');
  // Every positioning/box utility here is `focus:`-scoped, and that is load-bearing. `sr-only`
  // works by setting `position:absolute; width:1px; height:1px; padding:0; clip-path:inset(50%)`.
  // An unscoped `fixed`/`px-3`/`py-2` alongside it overrides those declarations in the cascade
  // (Tailwind orders by layer, not by class-attribute order), so the link would render permanently
  // visible as a 24px-wide box (`px-3`'s 12px gutters + `sr-only`'s 1px content) in the corner of
  // every page. Only colour/typography, which `sr-only` does not touch, may stay unscoped.
  link.className = visuallyHiddenClass({
    class: [
      // RTL (design_system_authoring.md §5j): `start-2` (`inset-inline-start`), not `left-2`. A
      // skip link belongs at the inline start, i.e. visually left in LTR and visually right in RTL,
      // because it is the first thing in reading order. Exactly one inline inset is set (never a
      // `start`+`end` pair), so `sr-only`'s `width:1px` is not over-constrained away.
      'focus:fixed focus:start-2 focus:top-2 focus:z-toast',
      'focus:rounded-control focus:bg-[color:var(--sb-surface)] focus:px-3 focus:py-2',
      'focus:shadow-md',
      'text-sm font-medium text-[color:var(--sb-app-fg)]',
      FOCUS_RING_CLASS,
      extra,
    ]
      .filter(Boolean)
      .join(' '),
    focusable: true,
  });
  link.textContent = label;
  if (href === undefined) return link;
  link.href = href;
  link.addEventListener('click', (event) => {
    const id = href.startsWith('#') ? href.slice(1) : href;
    const target = document.getElementById(id);
    if (!target) return;
    event.preventDefault();
    target.focus();
    if (document.activeElement === target) return;
    focusTransiently(target);
    target.scrollIntoView();
  });
  return link;
}

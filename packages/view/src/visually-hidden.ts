// The shared `sr-only`-equivalent class primitive.
//
// Why it exists. `'sr-only'` is Tailwind's built-in utility for visually hiding a node while
// keeping it in the accessibility tree, not a StateBloom concept, so a component that writes the
// literal string has no shared name and no shared place for a second mode. This module gives the
// convention one name (`visuallyHiddenClass`) and a `focusable` option: a skip-to-content link must
// be hidden until it receives keyboard focus, then fully visible. Tailwind v4 ships `not-sr-only` as
// the literal inverse of `sr-only`; combined with Tailwind's `focus:` variant, `focus:not-sr-only`
// is the standard idiom for a focus-revealed control.
//
// Why `packages/view`, not `packages/ui` (read before moving it). `@statebloom/ui` depends on
// `@statebloom/view`, never the reverse (see `packages/ui/package.json`'s `dependencies` vs
// `packages/view/package.json`'s). `announcer.ts` (this package) itself uses the `sr-only`
// convention (see its `createRegion`), so a constant living in `ui` would be unreachable from this
// package. Living here, both `@statebloom/view`'s own consumers (`announcer.ts`,
// `overlays/combobox.ts`) and every `@statebloom/ui` component (`checkbox.ts`, `switch.ts`,
// `slider.ts`, `date-picker.ts`) can import it; `ui` already imports directly from
// `@statebloom/view` throughout (see e.g. `switch.ts`'s
// `import { html, nothing, type TemplateResult } from '@statebloom/view'`), so this adds no new
// dependency edge.
//
// Naming (`design-system-authoring.md` §1): the grammar for "a primitive that is just classes" is
// `<name>Class(options): string`, as in `buttonClass(options)`. `visuallyHiddenClass` follows it
// rather than a bare string constant or a template-returning wrapper, which would be off-grammar for
// a class-only primitive.
//
// The `sb:` in front marks a class of a StateBloom component. `@statebloom/ui/variants.css` declares it for
// a Tailwind build, and `@statebloom/ui/styles.css` has the rules compiled; a page with neither writes the
// rule itself, for `.sb\\:sr-only`.
//
// Tailwind scanning: Tailwind v4's
// automatic content detection does not reach outside the Vite root or into workspace packages; the
// consumer's stylesheet `@source`s both `packages/ui/src` and `packages/view/src` so utility strings
// authored inside those packages still get scanned. Because `sb:focus:not-sr-only` is written here as a
// literal string token (not built at runtime from separately-scanned fragments), the whole token
// appears verbatim in this file's source text, so Tailwind's scanner sees it. Keep it literal.
import { cx } from './cx.js';

/** Options for {@link visuallyHiddenClass}. */
export interface VisuallyHiddenOptions {
  /** An additional class string appended last, so a consumer override composes on top. */
  class?: string;
  /**
   * When `true`, the node is hidden only while it lacks focus and becomes fully visible on
   * keyboard/programmatic focus (`focus:not-sr-only`), the skip-link idiom. Defaults to `false`:
   * always visually hidden, present in the accessibility tree.
   */
  focusable?: boolean;
}

/**
 * Compose the resolved class string for StateBloom's `sr-only`-equivalent utility. Visually
 * hides the element (clipped, collapsed, `overflow: hidden`) while keeping it present in the
 * accessibility tree; never `hidden`/`display: none`, which would remove the node from the
 * accessibility tree entirely.
 *
 * ```ts
 * html`<span class=${visuallyHiddenClass()}>Loading</span>`;
 * html`<a class=${visuallyHiddenClass({ focusable: true })} href="#main">Skip to content</a>`;
 * ```
 */
export function visuallyHiddenClass(options: VisuallyHiddenOptions = {}): string {
  const { focusable = false, class: extra } = options;
  return cx('sb:sr-only', focusable && 'sb:focus:not-sr-only', extra);
}

/** The visually-hidden declarations: the box Tailwind's `sr-only` produces, one pixel and clipped. */
const VISUALLY_HIDDEN: Readonly<Record<string, string>> = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  margin: '-1px',
  padding: '0',
  border: '0',
  overflow: 'hidden',
  'clip-path': 'inset(50%)',
  'white-space': 'nowrap',
};

/**
 * Visually hides `el` without a stylesheet: writes the `sr-only` declarations through the CSSOM
 * (`el.style.setProperty`), which a Content-Security-Policy without `'unsafe-inline'` allows, unlike
 * a `style` attribute in markup. For a node the package creates itself (the announcer's live
 * regions) that must stay hidden in an app that does not run Tailwind. Not exported from the
 * package entry; template authors use {@link visuallyHiddenClass}.
 */
export function applyVisuallyHidden(el: HTMLElement): void {
  for (const property in VISUALLY_HIDDEN)
    el.style.setProperty(property, VISUALLY_HIDDEN[property]!);
}

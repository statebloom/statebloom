// Breadcrumb primitive: a stateless lit-html template function, `breadcrumb(opts) => TemplateResult`.
// It renders the caller-owned `items` trail and reports a crumb click outward via `onClick`, the
// controlled idiom `pagination.ts` uses. Design reasoning: packages/ui/DESIGN.md, "breadcrumb.ts".
//
// Pattern: WAI-ARIA APG "Breadcrumb" (https://www.w3.org/WAI/ARIA/apg/patterns/breadcrumb/), with
// the current crumb as plain text (the GOV.UK and MDN convention). Markup: `<nav>` > `<ol>` > `<li>`.
//
// Rules:
//   - The list is an `<ol>`: the trail's order is the information.
//   - The last item is a `<span aria-current="page">`, never an `<a>`, even when it has `href` or
//     `onClick`.
//   - Separators are `<span aria-hidden="true">` DOM nodes, never CSS `content`. The glyph is `/`,
//     which needs no RTL mirroring.
//   - No arrow-key handling: each crumb is its own Tab stop.
//   - Crumbs are inline text targets (the SC 2.5.8 Inline exception): no `min-h-6`/`min-w-6`
//     padding, but a real `focus-visible` ring.
//   - Current and non-current crumbs differ by element and weight, never by colour alone. No tone
//     axis.
//   - No `h-*` on a text-bearing node (SC 1.4.12). A long trail wraps (`flex-wrap`); crumbs are never
//     dropped.
import {
  defineElement,
  html,
  nothing,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view/view';
import { cn } from './cn.js';
import { TemplateElement } from './configuration-element.js';

/** One entry in a breadcrumb trail. */
export interface BreadcrumbItem {
  /**
   * Destination for this crumb. Required on every item, including the last, for a uniform
   * caller-side shape (a path array where every node already carries a route), but the last item's
   * `href` is never rendered as a link; see packages/ui/DESIGN.md for why the current page is plain text.
   * Every other `href` is written to `<a href>` verbatim, with no scheme check: a
   * `javascript:` URL runs on click, exactly as it would in a hand-written anchor. Never pass an
   * untrusted URL; validate it (for example against an http(s)/relative allowlist) before it gets here.
   */
  readonly href: string;
  /** The crumb's visible and accessible label accepts only plain text because a breadcrumb
   * label is never more than a name/title. `TemplateResult` is unsupported. */
  readonly label: string;
  /**
   * Optional click handler, e.g. to route through an app-owned navigator instead of a full page
   * navigation (`event.preventDefault()` is the caller's responsibility, as
   * `pagination.ts`'s buttons leave clamping to the caller). Ignored on the current (last) item,
   * which renders no `<a>` at all.
   */
  readonly onClick?: (event: MouseEvent) => void;
}

/** Options for `breadcrumb()`. */
export interface BreadcrumbOptions {
  /**
   * Escape-hatch extra classes: the override contract (§2/§9). Merged last through `cn` onto the
   * `<nav>`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically wins.
   */
  readonly class?: string;
  /** The ordered trail, root first, current page last. An empty array renders an empty (but valid) landmark. */
  readonly items: readonly BreadcrumbItem[];
  /** Accessible name for the `<nav>` landmark. Defaults to a neutral, calm label; never left unnamed. */
  readonly label?: string;
  /** Passthrough to `data-testid`, the codebase-wide E2E/unit selector hook. */
  readonly testId?: string;
}

const navBase = 'w-full';
const listBase = 'flex flex-wrap items-center gap-x-1 gap-y-1 text-sm';
const crumbItemClass = 'flex items-center gap-1';
// Rounded so the focus ring below does not render as a square around inline text; matches
// `button.ts`'s own `focus-visible:ring-*` recipe verbatim so the ring reads identically everywhere
// in the system.
const crumbLinkClass =
  'rounded-control text-text-muted transition-colors hover:text-app-fg focus-visible:outline-hidden focus-visible:ring-focus focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface';
const crumbCurrentClass = 'font-medium text-app-fg';
// `select-none`: a decorative glyph should not be selectable/copyable as if it were trail content.
const separatorClass = 'text-text-soft select-none';

/** Compose the resolved class string for the breadcrumb `<nav>` (exported for callers and tests). */
export function breadcrumbClass(options: Pick<BreadcrumbOptions, 'class'>): string {
  // `extra` last so `cn` resolves conflicts for the consumer once `@statebloom/ui/merge`
  // is loaded (override contract, §2/§9).
  return cn(navBase, options.class);
}

/**
 * The generic Breadcrumb primitive:
 *
 * ```ts
 * breadcrumb({
 *   items: [
 *     { href: '/', label: 'Home' },
 *     { href: '/acme', label: 'Acme Corp' },
 *     { href: '/acme/riverside', label: 'Riverside Tower' },
 *   ],
 * });
 * ```
 */
export function breadcrumb(options: BreadcrumbOptions): TemplateResult {
  const { items, label = 'Breadcrumb', testId } = options;
  const lastIndex = items.length - 1;

  return html`<nav
    aria-label=${label}
    class=${breadcrumbClass(options)}
    data-testid=${testId ?? nothing}
  >
    <ol class=${listBase}>
      ${items.map((crumbItem, index) => {
        const isCurrent = index === lastIndex;
        return html`<li class=${crumbItemClass}>
          ${
            isCurrent
              ? html`<span aria-current="page" class=${crumbCurrentClass}>${crumbItem.label}</span>`
              : html`<a
                  class=${crumbLinkClass}
                  href=${crumbItem.href}
                  @click=${crumbItem.onClick ?? nothing}
                  >${crumbItem.label}</a
                >`
          }
          ${isCurrent ? nothing : html`<span aria-hidden="true" class=${separatorClass}>/</span>`}
        </li>`;
      })}
    </ol>
  </nav>`;
}

/**
 * `<sb-breadcrumb>`: {@link breadcrumb} as an element. To route a crumb without a page load, listen for
 * the native `click` on the tag (it bubbles from the crumb's `<a>`) and call `preventDefault()`, or
 * give the item an `onClick`.
 */
export class BreadcrumbElement extends TemplateElement<BreadcrumbOptions> {
  protected template(configuration: BreadcrumbOptions): TemplateResult {
    return breadcrumb(configuration);
  }
}

/** StateBloom's default tag for the breadcrumb (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link defineBreadcrumb} to register under another. */
export const BREADCRUMB_DEFAULT_TAG = 'sb-breadcrumb';

/**
 * Register {@link BreadcrumbElement} under `tag` (default {@link BREADCRUMB_DEFAULT_TAG}). Registration is
 * caller-invoked, so importing this module has no side effect, and idempotent via `defineElement`.
 */
export function defineBreadcrumb(tag: `${string}-${string}` = resolveTag('breadcrumb')): void {
  defineElement(tag, BreadcrumbElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-breadcrumb': BreadcrumbElement;
  }
}

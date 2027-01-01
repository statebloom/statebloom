// The links of an application's navigation: `<sb-side-nav>` and `sideNav(options, ...children)`. It
// styles a list the author wrote, with groups as `<details>`. Design reasoning: packages/ui/DESIGN.md,
// "side-nav.ts".
//
// Rules:
//   - The author's list stays as it is. The element adds `data-current` to the link that has
//     `aria-current="page"`, because ARIA is no styling hook (ADR-0008 §9), and opens the groups around it.
//   - A group is opened when a link becomes the current one, and never closed. The user can close it.
//   - The current link has a bar, a background and heavier text. The bar is a border, which forced colors
//     keep, and no other link has one: they would show a transparent border too.
//   - It is no landmark. The `<nav>` around it is the author's.
import {
  declaredElement,
  declareElement,
  elementFactory,
  type Additions,
  type FactoryOptions,
} from '@statebloom/view/element';
import { stylesheetCheck } from './stylesheet-check-gate.js';
import { defineElement, tag as resolveTag, type TemplateResult } from '@statebloom/view';

/** What `<sb-side-nav>` takes: the shared options of every element. The rest is its children. */
export const sideNavDeclaration = /* @__PURE__ */ declareElement({
  children: 'content',
  display: 'sb:block',
});

/** Options for `sideNav()`. */
export type SideNavOptions = FactoryOptions<typeof sideNavDeclaration>;

// `list-none` on a list in a `<nav>`: WebKit keeps its list semantics there. A `<summary>` keeps its
// `display`, which draws the triangle.
const sideNavClass = [
  'sb:text-sm sb:text-app-fg sb:[overflow-wrap:anywhere]',
  'sb:[&_ul]:m-0 sb:[&_ul]:list-none sb:[&_ul]:p-0 sb:[&_li+li]:mt-1 sb:[&_details>ul]:mt-1 sb:[&_details>ul]:ps-4',
  'sb:[&_:is(a,summary)]:min-h-[var(--sb-target-min,24px)] sb:[&_:is(a,summary)]:rounded-control sb:[&_:is(a,summary)]:px-3 sb:[&_:is(a,summary)]:py-2 sb:any-pointer-coarse:[&_:is(a,summary)]:py-3',
  'sb:[&_:is(a,summary):hover]:bg-surface-muted',
  'sb:[&_:is(a,summary):active]:translate-y-px sb:[&_:is(a,summary):active]:bg-surface-muted',
  'sb:[&_:is(a,summary):focus-visible]:outline-hidden sb:[&_:is(a,summary):focus-visible]:ring-focus sb:[&_:is(a,summary):focus-visible]:ring-inset sb:[&_:is(a,summary):focus-visible]:ring-focus-ring',
  'sb:[&_a]:box-border sb:[&_a]:flex sb:[&_a]:items-center sb:[&_a]:gap-2 sb:[&_a]:text-app-fg sb:[&_a]:no-underline',
  'sb:[&_summary]:box-border sb:[&_summary]:cursor-pointer sb:[&_summary]:font-medium',
  'sb:[&_a[data-current]]:border-s-4 sb:[&_a[data-current]]:border-current sb:[&_a[data-current]]:bg-accent-soft sb:[&_a[data-current]]:ps-2 sb:[&_a[data-current]]:font-semibold sb:[&_a[data-current]]:text-accent-soft-text',
].join(' ');

/**
 * `<sb-side-nav>`: the author's list of links, styled. Put it in a `<nav>` with a name:
 *
 * ```html
 * <nav aria-label="Main">
 *   <sb-side-nav>
 *     <ul>
 *       <li><a href="/" aria-current="page">Home</a></li>
 *       <li>
 *         <details>
 *           <summary>Reports</summary>
 *           <ul><li><a href="/reports/sales">Sales</a></li></ul>
 *         </details>
 *       </li>
 *     </ul>
 *   </sb-side-nav>
 * </nav>
 * ```
 *
 * The application sets `aria-current="page"`, in the page or from its router.
 */
export class SideNavElement extends /* @__PURE__ */ declaredElement(sideNavDeclaration) {
  readonly #links = new MutationObserver(() => this.#mark());

  protected override decorateTag(): Additions {
    stylesheetCheck?.();
    return { attributes: { 'data-testid': this.testId }, class: sideNavClass };
  }

  protected override updated(): void {
    this.#mark();
    this.#links.observe(this, {
      attributeFilter: ['aria-current'],
      childList: true,
      subtree: true,
    });
  }

  public override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#links.disconnect();
  }

  #mark(): void {
    for (const link of this.querySelectorAll('a[data-current], a[aria-current="page"]')) {
      const current = link.getAttribute('aria-current') === 'page';
      if (current === link.hasAttribute('data-current')) continue;
      link.toggleAttribute('data-current', current);
      if (!current) continue;
      for (
        let group = link.closest('details');
        group !== null && this.contains(group);
        group = group.parentElement!.closest('details')
      ) {
        group.open = true;
      }
    }
  }
}

/**
 * `<sb-side-nav>` for a lit template:
 *
 * ```ts
 * sideNav(
 *   {},
 *   html`<ul>
 *     <li><a href="/" aria-current=${path === '/' ? 'page' : nothing}>Home</a></li>
 *   </ul>`
 * );
 * ```
 */
export const sideNav: (options: SideNavOptions, ...children: readonly unknown[]) => TemplateResult =
  /* @__PURE__ */ elementFactory(SideNavElement, 'side-nav');

/** StateBloom's default tag for the side navigation (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag
 * to {@link defineSideNav} to register under another. */
export const SIDE_NAV_DEFAULT_TAG = 'sb-side-nav';

/**
 * Register {@link SideNavElement} under `tag` (default {@link SIDE_NAV_DEFAULT_TAG}). Registration is
 * caller-invoked, so importing this module has no side effect, and idempotent via `defineElement`.
 */
export function defineSideNav(tag: `${string}-${string}` = resolveTag('side-nav')): void {
  defineElement(tag, SideNavElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-side-nav': SideNavElement;
  }
}

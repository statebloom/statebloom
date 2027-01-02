// Breadcrumb primitive: a stateless lit-html template function, `breadcrumb(opts) => TemplateResult`.
// It renders the caller-owned `items` trail and reports a crumb the user follows via
// `onItemActivate`, the controlled idiom `pagination.ts` uses. Design reasoning: packages/ui/DESIGN.md, "breadcrumb.ts".
//
// Pattern: WAI-ARIA APG "Breadcrumb" (https://www.w3.org/WAI/ARIA/apg/patterns/breadcrumb/), with
// the current crumb as plain text (the GOV.UK and MDN convention). Markup: `<nav>` > `<ol>` > `<li>`.
//
// Rules:
//   - The list is an `<ol>`: the trail's order is the information.
//   - The last item is a `<span aria-current="page">`, never an `<a>`, even when it has an `href`.
//   - A crumb whose `href` could run script (`safeUrl`) is a plain `<span>`: no link, no Tab stop, no
//     report.
//   - Only a plain primary click or Enter is reported, so a modifier or the middle button still opens
//     the link in a new tab. Cancelling the report stops the link.
//   - Separators are `<span aria-hidden="true">` DOM nodes, never CSS `content`. The glyph is `/`,
//     which needs no RTL mirroring.
//   - No arrow-key handling: each crumb is its own Tab stop.
//   - Crumbs are text: 24px high (SC 2.5.8) at every density, and no larger with a coarse pointer.
//   - Current and non-current crumbs differ by element and weight, never by colour alone. No tone
//     axis.
//   - No `h-*` on a text-bearing node (SC 1.4.12). A long trail wraps (`flex-wrap`); crumbs are never
//     dropped.
//   - A list the author wrote in the tag stays as it is: the tag is the box and styles it, and the tag
//     is the landmark unless a `<nav>` inside it is. Its separator is a drawn line, so that no text is
//     generated.
import {
  declaredElement,
  declareElement,
  type Additions,
  type FactoryOptions,
} from '@statebloom/view/element';
import {
  defineElement,
  eventType,
  html,
  nothing,
  safeUrl,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view';
import { messageSource, type MessageSource } from '@statebloom/view/messages';
import { cn } from './cn.js';
import type { BreadcrumbMessages } from './messages.js';
import { TARGET_SIZE_FIXED_BLOCK_CLASS } from './target-size.js';

/** One entry in a breadcrumb trail. */
export interface BreadcrumbItem {
  /**
   * Destination for this crumb. Required on every item, including the last, for a uniform
   * caller-side shape (a path array where every node already carries a route), but the last item's
   * `href` is never rendered as a link; see packages/ui/DESIGN.md for why the current page is plain text.
   * An `href` that could run script (`javascript:`, `vbscript:` or `data:`; see `safeUrl` in
   * `@statebloom/view`) is refused: the crumb is plain text, with no link and no report. Any other
   * URL is written as given, so check an untrusted one yourself if it must not leave your site.
   */
  readonly href: string;
  /** The crumb's visible and accessible label accepts only plain text because a breadcrumb
   * label is never more than a name/title. `TemplateResult` is unsupported. */
  readonly label: string;
}

/** Detail of the `item-activate` event of `<sb-breadcrumb>`. */
export interface BreadcrumbItemActivateDetail {
  /** Its position in `items`. */
  readonly index: number;
  /** The entry the user followed. */
  readonly item: BreadcrumbItem;
}

const breadcrumbText: MessageSource<BreadcrumbMessages> = /* @__PURE__ */ messageSource({
  breadcrumb: { label: 'Breadcrumb' },
});

/** What `<sb-breadcrumb>` takes: its attribute, its property, its event and the shared options of
 * `breadcrumb()`. */
export const breadcrumbDeclaration = /* @__PURE__ */ declareElement({
  display: 'sb:contents',
  events: {
    /** The user followed a crumb. Cancel it to stop the link. */
    'item-activate': eventType<BreadcrumbItemActivateDetail>({ cancelable: true }),
  },
  messages: breadcrumbText,
  props: {
    /** Accessible name for the `<nav>` landmark. Default: the `label` message, "Breadcrumb". */
    label: { type: 'string' },
  },
  properties: {
    /** The ordered trail, root first, current page last. An empty array renders an empty (but valid)
     * landmark. */
    items: undefined as readonly BreadcrumbItem[] | undefined,
  },
  required: ['items'],
  rootClass: true,
  control: {
    authored: ':is(ol, ul)',
    markup: '<ol><li><a href="/">…</a></li></ol>',
    // It renders no control: each crumb is its own stop.
    rendered: ':not(*)',
  },
});

/** Options for `breadcrumb()`. */
export interface BreadcrumbOptions extends Omit<
  FactoryOptions<typeof breadcrumbDeclaration>,
  'onItemActivate'
> {
  /**
   * Escape-hatch extra classes: the override contract (§2/§9). Merged last through `cn` onto the
   * `<nav>`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically wins.
   */
  readonly class?: string | undefined;
  /**
   * Called for a plain primary click or Enter on a crumb, with the native click. To route through an
   * application's own navigator, call `event.preventDefault()`.
   */
  readonly onItemActivate?:
    | ((detail: BreadcrumbItemActivateDetail, event: MouseEvent) => void)
    | undefined;
}

const navBase = 'sb:w-full';
const listBase =
  'sb:m-0 sb:flex sb:flex-wrap sb:items-center sb:gap-x-1 sb:gap-y-1 sb:p-0 sb:text-sm';
const crumbItemClass = 'sb:flex sb:items-center sb:gap-1';
// Rounded so the focus ring below does not render as a square around inline text; matches
// `button.ts`'s own `focus-visible:ring-*` recipe verbatim so the ring reads identically everywhere
// in the system.
const crumbLinkClass = `sb:inline-flex ${TARGET_SIZE_FIXED_BLOCK_CLASS} sb:items-center sb:rounded-control sb:text-text-muted sb:transition-colors sb:hover:text-app-fg sb:active:text-app-fg sb:active:underline sb:focus-visible:outline-hidden sb:focus-visible:ring-focus sb:focus-visible:ring-focus-ring sb:focus-visible:ring-offset-2 sb:focus-visible:ring-offset-surface`;
const crumbCurrentClass = 'sb:font-medium sb:text-app-fg';
// The link's resting colour, without its hover and focus styles.
const crumbRefusedClass = 'sb:text-text-muted';
// `select-none`: a decorative glyph should not be selectable/copyable as if it were trail content.
const separatorClass = 'sb:text-text-soft sb:select-none';

// The written form: the tag is the box, and it styles the list the author wrote, as the classes above
// style the rendered one. The separator is a slanted line after each crumb but the last.
const writtenBase =
  'sb:[&:not([hidden])]:block sb:w-full sb:[&_:is(ol,ul)]:m-0 sb:[&_:is(ol,ul)]:flex sb:[&_:is(ol,ul)]:list-none sb:[&_:is(ol,ul)]:flex-wrap sb:[&_:is(ol,ul)]:items-center sb:[&_:is(ol,ul)]:gap-x-1 sb:[&_:is(ol,ul)]:gap-y-1 sb:[&_:is(ol,ul)]:p-0 sb:[&_:is(ol,ul)]:text-sm sb:[&_li]:flex sb:[&_li]:items-center sb:[&_li]:gap-1 sb:[&_li]:text-text-muted sb:[&_li:not(:last-child)]:after:content-[""] sb:[&_li:not(:last-child)]:after:mx-0.5 sb:[&_li:not(:last-child)]:after:h-[1em] sb:[&_li:not(:last-child)]:after:rotate-[20deg] sb:[&_li:not(:last-child)]:after:border-s sb:[&_li:not(:last-child)]:after:border-text-soft sb:[&_a]:inline-flex sb:[&_a]:min-h-[24px] sb:[&_a]:items-center sb:[&_a]:rounded-control sb:[&_a]:text-text-muted sb:[&_a]:no-underline sb:[&_a]:transition-colors sb:[&_a:hover]:text-app-fg sb:[&_a:active]:text-app-fg sb:[&_a:active]:underline sb:[&_a:focus-visible]:outline-hidden sb:[&_a:focus-visible]:ring-focus sb:[&_a:focus-visible]:ring-focus-ring sb:[&_a:focus-visible]:ring-offset-2 sb:[&_a:focus-visible]:ring-offset-surface sb:[&_li:last-child]:font-medium sb:[&_li:last-child]:text-app-fg sb:[&_li:last-child_a]:text-app-fg';

/** Compose the resolved class string for the breadcrumb `<nav>` (exported for callers and tests). */
export function breadcrumbClass(options: Pick<BreadcrumbOptions, 'class'>): string {
  // `extra` last so `cn` resolves conflicts for the consumer once `@statebloom/ui/merge`
  // is loaded (override contract, §2/§9).
  return cn(navBase, options.class);
}

/** A crumb before the last one: a link, or plain text when its `href` could run script. */
function ancestorCrumb(
  item: BreadcrumbItem,
  index: number,
  onItemActivate: BreadcrumbOptions['onItemActivate']
): TemplateResult {
  const href = safeUrl(item.href);
  // Not an `<a>` without `href`: a click would then work with a pointer and not with a keyboard.
  if (href === undefined) return html`<span class=${crumbRefusedClass}>${item.label}</span>`;
  const activate = (event: MouseEvent): void => {
    // Enter on a link arrives as a primary click without modifiers.
    const plain =
      event.button === 0 && !(event.altKey || event.ctrlKey || event.metaKey || event.shiftKey);
    if (plain && !event.defaultPrevented) onItemActivate?.({ index, item }, event);
  };
  return html`<a class=${crumbLinkClass} href=${href} @click=${activate}>${item.label}</a>`;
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
  const { items, testId } = options;
  const label = options.label ?? breadcrumbText.read(options.messages).label;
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
              : ancestorCrumb(crumbItem, index, options.onItemActivate)
          }
          ${isCurrent ? nothing : html`<span aria-hidden="true" class=${separatorClass}>/</span>`}
        </li>`;
      })}
    </ol>
  </nav>`;
}

/**
 * `<sb-breadcrumb>`: {@link breadcrumb} as an element. To route a crumb without a page load, listen
 * for `item-activate` on the tag and call `preventDefault()`.
 *
 * Or write the list of links inside the tag, which shows without scripts. The element then styles that
 * list and `items` has no effect. Its links are your own: a router listens for their `click`, and
 * `item-activate` does not fire.
 *
 * ```html
 * <sb-breadcrumb>
 *   <nav aria-label="Breadcrumb">
 *     <ol>
 *       <li><a href="/">Home</a></li>
 *       <li aria-current="page">Riverside Tower</li>
 *     </ol>
 *   </nav>
 * </sb-breadcrumb>
 * ```
 */
export class BreadcrumbElement extends /* @__PURE__ */ declaredElement(breadcrumbDeclaration) {
  protected override decorateTag(): Additions {
    const list = this.control;
    if (list === null) return {};
    // A `<nav>` the author wrote inside the tag is the landmark.
    const nav = list.closest('nav');
    const written = nav !== null && this.contains(nav);
    return {
      attributes: {
        'aria-label': written ? undefined : (this.label ?? this.text.label),
        'data-testid': this.testId,
        role: written ? undefined : 'navigation',
      },
      class: cn(writtenBase, this.rootClass),
    };
  }

  protected override template(): TemplateResult {
    return breadcrumb({
      class: this.rootClass,
      items: this.items!,
      label: this.label,
      messages: this.messages,
      onItemActivate: this.#activate,
      testId: this.testId,
    });
  }

  readonly #activate = (detail: BreadcrumbItemActivateDetail, event: MouseEvent): void => {
    if (!this.emit('item-activate', detail)) event.preventDefault();
  };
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

declare module '@statebloom/view/element' {
  interface ItemActivateDetails {
    readonly breadcrumb: BreadcrumbItemActivateDetail;
  }
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-breadcrumb': BreadcrumbElement;
  }
}

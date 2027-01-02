// Pagination primitive: a stateless lit-html template function, `pagination(opts) =>
// TemplateResult`, rendering the caller-owned `page`/`pageCount`/`siblingCount` and reporting page
// changes via `onPageChange`. Design reasoning: packages/ui/DESIGN.md, "pagination.ts".
//
// Rules:
//   - Markup: `<nav>` > `<ul>` > `<li>` holding Previous, the page range, and Next. Each button is its
//     own Tab stop; no roving tabindex.
//   - Buttons are native `<button>`s styled with `buttonClass({ variant, size })`, not `button()`,
//     which cannot set `aria-current`.
//   - The current page has `aria-current="page"` for assistive technology and `data-current` for
//     styling, Previous/Next at an end `aria-disabled` and `data-disabled` (ADR-0008).
//   - Previous/Next at the first/last page (or with no pages) carry `aria-disabled="true"`, never the
//     native `disabled`, and bind no click: a button the user just pressed keeps keyboard focus
//     instead of dropping it to `<body>`, as `button({ loading })` does.
//   - The page buttons are keyed by page number, so when the window shifts (1 … 5 6 7 … 12 after
//     choosing 7 becomes 1 … 6 7 8 … 12) focus stays on the button for the page that was chosen.
//   - A page the user chooses is announced politely with the compact label, "Page N of M", since focus
//     stays on the control (WCAG 4.1.3). `silent` leaves that to the application.
//   - Previous/Next are text labels, not icons. The text comes from the message catalog; its English is
//     neutral and never contains "!".
//   - Reflow: the `<nav>` is a full-width `@container`. The numbered range and the compact
//     "Page N of M" `<li>` are both always rendered; container-query variants hide one with
//     `display: none`, never `visibility: hidden`. Previous/Next stay visible at every width. The
//     compact label is text, not a button.
//   - `<sb-pagination>` around a list of links the author wrote renders nothing. The tag's classes style
//     the links where they are, and `data-current` marks the one that has `aria-current="page"`.
import { announce } from '@statebloom/view/announcer';
import {
  type Additions,
  type ControlAdditions,
  declaredElement,
  declareElement,
  type FactoryOptions,
} from '@statebloom/view/element';
import {
  defineElement,
  eventType,
  html,
  ifDefined,
  keyedRepeat,
  nothing,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view';
import { messageSource, type MessageSource } from '@statebloom/view/messages';
import { cn } from './cn.js';
import { buttonClass } from './button.js';
import type { PaginationMessages } from './messages.js';

const paginationText: MessageSource<PaginationMessages> = /* @__PURE__ */ messageSource({
  pagination: {
    compactPage: (page, pageCount) => `Page ${page} of ${pageCount}`,
    label: 'Pagination',
    next: 'Next',
    nextPage: 'Next page',
    page: (page) => `Page ${page}`,
    previous: 'Previous',
    previousPage: 'Previous page',
  },
});

/**
 * The pure page-list algorithm (the crux of this primitive, kept free of DOM/lit so it can be
 * unit-tested exhaustively in isolation). Returns the ordered sequence of items to render: 1-based page
 * numbers and `'ellipsis'` placeholders.
 *
 * Behavior:
 *   - The first page (`1`) and last page (`pageCount`) are always included.
 *   - `siblingCount` pages are shown on each side of `page`: a "sliding window" of width
 *     `siblingCount * 2 + 1` centered on `page`. Near either boundary the window shifts without
 *     shrinking, so the visible block stays full width regardless of where
 *     `page` sits (e.g. `page=1, pageCount=10, siblingCount=1` shows `[1, 2, 3]`, not just `[1, 2]`:
 *     the window that would have started before page 1 is shifted right by the deficit instead of
 *     clipped).
 *   - Once first/last/window are unioned into a sorted set of shown pages, each gap between
 *     consecutive shown pages is resolved: a gap of exactly one page (i.e. exactly one page number is
 *     missing) shows that page directly (an ellipsis must never stand in for a single hidden page),
 *     while a gap of more than one page collapses to a single `'ellipsis'`.
 *   - When `pageCount` is small enough that the window plus first/last would already cover every page
 *     (`pageCount <= siblingCount * 2 + 5`, i.e. first + last + current + a full sibling window on
 *     each side, the "roughly 5 + 2*siblingCount" threshold), every page `1..pageCount` is returned
 *     directly with no ellipses. This falls out as the boundary case of the same window/gap logic.
 *
 * Defensive behavior: `pageCount <= 0` returns `[]`; `pageCount === 1` returns `[1]`. An out-of-range
 * `page` (below 1 or above `pageCount`) is clamped into `[1, pageCount]` before computing the window:
 * the algorithm always reasons about a valid current page, it just tolerates a caller passing a stale
 * or momentarily out-of-sync one rather than producing a nonsensical range.
 */
export function paginationRange(params: {
  readonly page: number;
  readonly pageCount: number;
  readonly siblingCount?: number;
}): Array<number | 'ellipsis'> {
  const { page, pageCount, siblingCount: rawSiblingCount = 1 } = params;

  if (pageCount <= 0) {
    return [];
  }
  if (pageCount === 1) {
    return [1];
  }

  // Defensive: a negative/fractional siblingCount would otherwise corrupt the window arithmetic below.
  const siblingCount = Math.max(0, Math.trunc(rawSiblingCount));

  // Everything fits without an ellipsis: first + last + current + a full sibling window on each side.
  const totalVisibleWhenFlat = siblingCount * 2 + 5;
  if (pageCount <= totalVisibleWhenFlat) {
    return integerRange(1, pageCount);
  }

  const clampedPage = Math.min(Math.max(page, 1), pageCount);

  // A width-(siblingCount*2+1) window centered on the current page, shifted (not shrunk) to stay
  // inside [1, pageCount] when it would otherwise run past a boundary.
  let siblingsStart = clampedPage - siblingCount;
  let siblingsEnd = clampedPage + siblingCount;
  if (siblingsStart < 1) {
    siblingsEnd += 1 - siblingsStart;
    siblingsStart = 1;
  }
  if (siblingsEnd > pageCount) {
    siblingsStart -= siblingsEnd - pageCount;
    siblingsEnd = pageCount;
  }
  siblingsStart = Math.max(siblingsStart, 1);
  siblingsEnd = Math.min(siblingsEnd, pageCount);

  const shown = new Set<number>([1, pageCount]);
  for (let p = siblingsStart; p <= siblingsEnd; p += 1) {
    shown.add(p);
  }

  const sorted = [...shown].sort((a, b) => a - b);
  const result: Array<number | 'ellipsis'> = [];
  let previous: number | undefined;
  for (const current of sorted) {
    if (previous === undefined) {
      result.push(current);
    } else {
      const gap = current - previous;
      if (gap === 1) {
        result.push(current);
      } else if (gap === 2) {
        // Exactly one page is missing between `previous` and `current`: show it directly rather than
        // collapsing it behind an ellipsis (an ellipsis must never hide just one page).
        result.push(previous + 1, current);
      } else {
        result.push('ellipsis', current);
      }
    }
    previous = current;
  }
  return result;
}

function integerRange(start: number, end: number): number[] {
  const length = end - start + 1;
  return Array.from({ length }, (_, i) => start + i);
}

/** `text` when it can name a control, i.e. it has a letter or digit; a bare symbol cannot. */
const wordsOf = (text: string | undefined): string | undefined =>
  text !== undefined && /[\p{L}\p{N}]/u.test(text) ? text : undefined;

/** Detail of the `page-change` event of `<sb-pagination>`. */
export interface PaginationPageChangeDetail {
  /** The page the user chose, 1-based. */
  readonly page: number;
}

/** The page shown as current: `page` held inside `[1, pageCount]`, 1 without pages. */
const shownPage = (page: number, pageCount: number): number =>
  Math.min(Math.max(page, 1), Math.max(pageCount, 1));

/** What `<sb-pagination>` takes: its attributes, its properties, its event and the shared options of
 * `pagination()`. */
export const paginationDeclaration = /* @__PURE__ */ declareElement({
  display: 'sb:contents',
  events: {
    /** The user chose a page. `page` is that page already. */
    'page-change': eventType<PaginationPageChangeDetail>(),
  },
  messages: paginationText,
  props: {
    /** Current page, 1-based. Clamped into `[1, pageCount]` for display. */
    page: { type: 'number' },
    /** Total pages. `0` (no results) renders the controls disabled with no "Page N of M" text. */
    pageCount: { type: 'number' },
    /** Pages shown on each side of the current one. */
    siblingCount: 1,
    /** Accessible name for the `<nav>` landmark. Default: the `label` message, "Pagination". */
    label: { type: 'string' },
    /**
     * Do not announce the page the user chose, for an application that announces the change itself.
     * By default it is announced politely, with `compactPageLabel`. A page set from code is never
     * announced.
     */
    silent: false,
  },
  properties: {
    /**
     * Accessible label for a page button. Default: the `page` message, "Page 3"; the current page
     * carries `aria-current="page"` rather than restating "current" in the label text.
     */
    pageLabel: undefined as ((page: number) => string) | undefined,
    /**
     * Compact current-page context shown in place of the numbered page range at narrow container
     * widths: plain text with no interactive control, so its wording supplies context rather than an
     * action. Default: the `compactPage` message, "Page 3 of 12".
     */
    compactPageLabel: undefined as ((page: number, pageCount: number) => string) | undefined,
  },
  required: ['page', 'pageCount'],
  rootClass: true,
  control: {
    // not-ui-text: a selector
    authored: 'li a',
    // not-ui-text: markup in a message for developers
    markup: '<nav aria-label="Pagination"><ul><li><a href="?page=1">…</a></li></ul></nav>',
    native: ['page', 'pageCount', 'siblingCount', 'label'],
    rendered: 'button',
  },
});

/**
 * Options for `pagination()`. Of its `messages`: the accessible name of a button has to contain its
 * visible text (WCAG 2.5.3), so one of `next` and `nextPage` alone sets both: `nextPage` is then
 * also the text, and `next` also the name. A symbol such as `›` as `next` keeps the name.
 * `previous` and `previousPage` work the same way.
 */
export interface PaginationOptions extends Omit<
  FactoryOptions<typeof paginationDeclaration>,
  'onPageChange'
> {
  /**
   * Escape-hatch extra classes: the override contract (§2/§9). Merged last through `cn` onto the
   * `<nav>`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically wins.
   */
  readonly class?: string | undefined;
  /**
   * Called with the page the user chose and the native click. The neighbour is computed from the
   * clamped current page, so if `page` is out of `[1, pageCount]` (e.g. the data shrank) the UI
   * shows the nearest valid page as current and nothing is reported to correct it; the caller owns
   * reconciling `page`.
   */
  readonly onPageChange?:
    | ((detail: PaginationPageChangeDetail, event: MouseEvent) => void)
    | undefined;
}

// `@container` (Tailwind v4) sets `container-type: inline-size` on the nav itself; `flex w-full` makes
// the nav's own resolved width reflect the space its caller gives it (rather than shrinking to
// content), which is what makes that container-type measurement meaningful. See packages/ui/DESIGN.md for
// why this is a container query and not a viewport media query.
const navBase = 'sb:flex sb:w-full sb:@container';
// `list-none` drops the `<ul>`/`<li>` markers: styles.css ships without a reset, so the browser's list default would show them.
const listBase = 'sb:m-0 sb:flex sb:flex-wrap sb:items-center sb:gap-1 sb:p-0 sb:list-none';
const ellipsisClass =
  'sb:inline-flex sb:min-w-8 sb:items-center sb:justify-center sb:px-1 sb:text-text-muted';
// Below this container width, every numbered/ellipsis `<li>` (marked `data-pagination-range`) is
// hidden (AT + visually: `hidden` is `display: none`, restored to the `<li>` default of `list-item`
// once there is room) in favor of the single compact "Page N of M" `<li>` (marked
// `data-pagination-compact`); above it, the reverse. Two opposite variants of one threshold, so
// exactly one group is visible/operable at a time; Previous/Next carry neither class and are
// always visible.
// Previous/Next at the ends stay focusable (`aria-disabled`, not the native `disabled`, which drops
// focus from a button the user just pressed), so they get the native disabled look here and their
// click is not bound.
const endButtonDisabledClass =
  'sb:data-[disabled]:pointer-events-none sb:data-[disabled]:opacity-50 sb:data-[disabled]:border-transparent';
// Forced colors give the filled current page the border every other page has, so it takes a
// thicker one in `Highlight`, on the same `::before` that draws it.
const currentPageClass =
  'sb:forced-colors:data-[current]:before:border-2 sb:forced-colors:data-[current]:before:[border-color:Highlight]';
const rangeItemClass = 'sb:hidden sb:@sb-sm:list-item';
const compactItemClass = 'sb:@sb-sm:hidden';

// The written form: the look of the buttons above, from the tag, so that nothing is written on a link but
// `data-current`. Previous and Next are the links with `rel="prev"` and `rel="next"`, and a link without
// `href` is one that leads nowhere now. The list wraps where it is narrow.
const writtenClass = [
  'sb:[&:not([hidden])]:block sb:text-sm sb:text-app-fg',
  'sb:[&_:is(ul,ol)]:m-0 sb:[&_:is(ul,ol)]:flex sb:[&_:is(ul,ol)]:flex-wrap sb:[&_:is(ul,ol)]:items-center sb:[&_:is(ul,ol)]:gap-1 sb:[&_:is(ul,ol)]:list-none sb:[&_:is(ul,ol)]:p-0',
  'sb:[&_a]:box-border sb:[&_a]:flex sb:[&_a]:min-h-[max(var(--sb-control-sm,2rem),var(--sb-target-min,24px))] sb:[&_a]:items-center sb:[&_a]:rounded-control sb:[&_a]:border sb:[&_a]:border-border-strong sb:[&_a]:px-3 sb:[&_a]:py-0.5 sb:[&_a]:font-medium sb:[&_a]:text-app-fg sb:[&_a]:no-underline',
  'sb:[&_a:is([rel~=prev],[rel~=next])]:border-0 sb:[&_a:not([href],[data-current])]:opacity-50',
  'sb:[&_a[href]:not([data-current]):is(:hover,:active)]:bg-surface-muted sb:[&_a[href]:active]:translate-y-px',
  'sb:[&_a:focus-visible]:outline-hidden sb:[&_a:focus-visible]:ring-focus sb:[&_a:focus-visible]:ring-focus-ring sb:[&_a:focus-visible]:ring-offset-2 sb:[&_a:focus-visible]:ring-offset-surface',
  'sb:[&_a[data-current]]:border-transparent sb:[&_a[data-current]]:bg-accent-strong sb:[&_a[data-current]]:text-accent-contrast sb:[&_a[data-current][href]:is(:hover,:active)]:bg-accent-strong-hover sb:forced-colors:[&_a[data-current]]:border-2 sb:forced-colors:[&_a[data-current]]:border-[Highlight]',
].join(' ');

/**
 * The generic Pagination primitive:
 *
 * ```ts
 * pagination({ page: 3, pageCount: 12, onPageChange: (detail) => (page = detail.page) });
 * pagination({ page: 1, pageCount: 3 }); // small pageCount — every page shown, no ellipsis
 * ```
 */
export function pagination(options: PaginationOptions): TemplateResult {
  const { messages: own } = options;
  const text = paginationText.read(own);
  const {
    page,
    pageCount,
    testId,
    class: extra,
    compactPageLabel = text.compactPage,
    onPageChange,
    pageLabel = text.page,
    siblingCount = 1,
    silent = false,
  } = options;
  const label = options.label ?? text.label;

  const prevLabel = own?.previousPage ?? wordsOf(own?.previous) ?? text.previousPage;
  const nextLabel = own?.nextPage ?? wordsOf(own?.next) ?? text.nextPage;
  const prevText = own?.previous ?? own?.previousPage ?? text.previous;
  const nextText = own?.next ?? own?.nextPage ?? text.next;
  const clampedPage = shownPage(page, pageCount);
  const isFirst = clampedPage <= 1;
  const isLast = clampedPage >= pageCount;
  const choose = (next: number, event: MouseEvent): void => {
    // Without a handler the page cannot change, and the current page is no change.
    if (onPageChange === undefined) return;
    onPageChange({ page: next }, event);
    if (!silent && next !== clampedPage) announce(compactPageLabel(next, pageCount));
  };
  // Keyed by page number, so a page's button is the same element before and after the window shifts
  // and keyboard focus stays on the page the user chose. The ellipses are keyed by the page they
  // follow.
  const keyedItems = paginationRange({ page: clampedPage, pageCount, siblingCount }).map(
    (item, i, all) => ({ item, key: item === 'ellipsis' ? `…${all[i - 1]}` : item })
  );

  return html`<nav aria-label=${label} class=${cn(navBase, extra)} data-testid=${testId ?? nothing}>
    <ul class=${listBase}>
      <li>
        <button
          aria-disabled=${ifDefined(isFirst ? 'true' : undefined)}
          aria-label=${prevLabel}
          class=${buttonClass({ class: endButtonDisabledClass, size: 'sm', variant: 'ghost' })}
          ?data-disabled=${isFirst}
          type="button"
          @click=${isFirst ? nothing : (event: MouseEvent) => choose(clampedPage - 1, event)}
        >
          ${prevText}
        </button>
      </li>
      ${keyedRepeat(
        keyedItems,
        (entry) => entry.key,
        ({ item }) =>
          item === 'ellipsis'
            ? html`<li class=${rangeItemClass} data-pagination-range>
                <span aria-hidden="true" class=${ellipsisClass}>&hellip;</span>
              </li>`
            : html`<li class=${rangeItemClass} data-pagination-range>
                <button
                  aria-current=${ifDefined(item === clampedPage ? 'page' : undefined)}
                  aria-label=${pageLabel(item)}
                  class=${buttonClass({
                    class: currentPageClass,
                    size: 'sm',
                    variant: item === clampedPage ? 'primary' : 'outline',
                  })}
                  ?data-current=${item === clampedPage}
                  type="button"
                  @click=${(event: MouseEvent) => choose(item, event)}
                >
                  ${item}
                </button>
              </li>`
      )}
      ${
        pageCount < 1
          ? nothing
          : html`<li class=${compactItemClass} data-pagination-compact>
              ${compactPageLabel(clampedPage, pageCount)}
            </li>`
      }
      <li>
        <button
          aria-disabled=${ifDefined(isLast ? 'true' : undefined)}
          aria-label=${nextLabel}
          class=${buttonClass({ class: endButtonDisabledClass, size: 'sm', variant: 'ghost' })}
          ?data-disabled=${isLast}
          type="button"
          @click=${isLast ? nothing : (event: MouseEvent) => choose(clampedPage + 1, event)}
        >
          ${nextText}
        </button>
      </li>
    </ul>
  </nav>`;
}

/**
 * `<sb-pagination>`: {@link pagination} as an element. When the user chooses a page it sets `page`
 * and then fires `page-change`. A write of `page` always applies, so a host can go back in the event.
 *
 * Around a list of links it renders nothing and styles them. They work without scripts:
 *
 * ```html
 * <sb-pagination>
 *   <nav aria-label="Results pages">
 *     <ul>
 *       <li><a rel="prev" href="?page=1">Previous</a></li>
 *       <li><a href="?page=1">1</a></li>
 *       <li><a href="?page=2" aria-current="page">2</a></li>
 *       <li><a href="?page=3">3</a></li>
 *       <li><a rel="next" href="?page=3">Next</a></li>
 *     </ul>
 *   </nav>
 * </sb-pagination>
 * ```
 *
 * The browser or the application's router follows a link, so `page-change` does not fire.
 */
export class PaginationElement extends /* @__PURE__ */ declaredElement(paginationDeclaration) {
  /** The first link that leads somewhere: on the first page Previous has no `href`, and takes no focus. */
  protected override get focusTarget(): HTMLElement | null {
    return this.querySelector('a[href], button');
  }

  protected override decorateTag(): Additions {
    if (this.control === null) return {};
    return {
      attributes: { 'data-testid': this.testId },
      class: cn(writtenClass, this.rootClass),
    };
  }

  protected override decorate(): ControlAdditions {
    // Never written. Naming it has the element look again when a host moves it to another link.
    return { attributes: { 'aria-current': undefined } };
  }

  protected override updated(): void {
    if (this.control === null) return;
    for (const link of this.querySelectorAll('a')) {
      const current = link.getAttribute('aria-current') === 'page';
      if (current !== link.hasAttribute('data-current')) {
        link.toggleAttribute('data-current', current);
      }
    }
  }

  protected override template(): TemplateResult {
    return pagination({
      class: this.rootClass,
      compactPageLabel: this.compactPageLabel,
      label: this.label,
      messages: this.messages,
      onPageChange: this.#choose,
      page: this.page!,
      pageCount: this.pageCount!,
      pageLabel: this.pageLabel,
      // Announced below, once the host has had its say on the page.
      silent: true,
      siblingCount: this.siblingCount,
      testId: this.testId,
    });
  }

  readonly #choose = (detail: PaginationPageChangeDetail): void => {
    const before = shownPage(this.page!, this.pageCount!);
    this.page = detail.page;
    this.emit('page-change', detail);
    // A host can go back, to another page or to fewer pages in the event: what the element then
    // shows is said.
    const count = this.pageCount!;
    const now = shownPage(this.page!, count);
    if (this.silent || now === before || count < 1) return;
    const label = this.compactPageLabel ?? paginationText.read(this.messages).compactPage;
    announce(label(now, count));
  };
}

/** StateBloom's default tag for the pagination (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link definePagination} to register under another. */
export const PAGINATION_DEFAULT_TAG = 'sb-pagination';

/**
 * Register {@link PaginationElement} under `tag` (default {@link PAGINATION_DEFAULT_TAG}). Registration is
 * caller-invoked, so importing this module has no side effect, and idempotent via `defineElement`.
 */
export function definePagination(tag: `${string}-${string}` = resolveTag('pagination')): void {
  defineElement(tag, PaginationElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementEventMap {
    'page-change': CustomEvent<PaginationPageChangeDetail>;
  }
  interface HTMLElementTagNameMap {
    'sb-pagination': PaginationElement;
  }
}

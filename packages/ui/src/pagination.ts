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
//   - Previous/Next are text labels, not icons. Default copy is neutral and never contains "!";
//     every label is caller-overridable.
//   - Reflow: the `<nav>` is a full-width `@container`. The numbered range and the compact
//     "Page N of M" `<li>` are both always rendered; container-query variants hide one with
//     `display: none`, never `visibility: hidden`. Previous/Next stay visible at every width. The
//     compact label is text, not a button.
import {
  defineElement,
  html,
  ifDefined,
  keyedRepeat,
  nothing,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view/view';
import { cn } from './cn.js';
import { TemplateElement } from './configuration-element.js';
import { buttonClass } from './button.js';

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

/** Options for `pagination()`. */
export interface PaginationOptions {
  /**
   * Escape-hatch extra classes: the override contract (§2/§9). Merged last through `cn` onto the
   * `<nav>`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically wins.
   */
  readonly class?: string;
  /**
   * Compact current-page context shown in place of the numbered page range at narrow container
   * widths: plain text with no interactive control, so its wording supplies context rather than an action.
   * Defaults to a neutral `Page {page} of {pageCount}`.
   */
  readonly compactPageLabel?: (page: number, pageCount: number) => string;
  /** Accessible name for the `<nav>` landmark. Defaults to a neutral, non-coercive label. */
  readonly label?: string;
  /**
   * Accessible label for the Next control. Defaults to a neutral, non-coercive label. When passed, it is
   * also the button's visible text unless `nextText` is given, so the accessible name always contains
   * the visible text (WCAG 2.5.3) and a localised label localises the button.
   */
  readonly nextLabel?: string;
  /**
   * Visible text of the Next control. Defaults to `nextLabel` when passed, else "Next". Without a
   * `nextLabel`, a text with a letter or digit is also the accessible name; a symbol such as `›`
   * keeps the default name. When you pass both, make `nextLabel` contain this text.
   */
  readonly nextText?: string;
  /**
   * Called with the page the user chose. The neighbour is computed from the clamped current page, so
   * if `page` is out of `[1, pageCount]` (e.g. the data shrank) the UI shows the nearest valid page as
   * current and `onPageChange` is not called to correct it; the caller owns reconciling `page`.
   */
  readonly onPageChange?: (page: number) => void;
  /** Current page, 1-based. Clamped into `[1, pageCount]` for display. */
  readonly page: number;
  /** Total pages. `0` (no results) renders the controls disabled with no "Page N of M" text. */
  readonly pageCount: number;
  /**
   * Accessible label for a page button. Defaults to a neutral `Page {n}`; the current page carries
   * `aria-current="page"` rather than restating "current" in the label text, so copy stays uniform and
   * calm across every page button.
   */
  readonly pageLabel?: (page: number) => string;
  /**
   * Accessible label for the Previous control. Defaults to a neutral, non-coercive label. When passed,
   * it is also the button's visible text unless `prevText` is given (see `nextLabel`).
   */
  readonly prevLabel?: string;
  /** Visible text of the Previous control. Defaults to `prevLabel` when passed, else "Previous"
   * (see `nextText`). */
  readonly prevText?: string;
  readonly siblingCount?: number;
  /** Passthrough to `data-testid`, the codebase-wide E2E/unit selector hook. */
  readonly testId?: string;
}

// `@container` (Tailwind v4) sets `container-type: inline-size` on the nav itself; `flex w-full` makes
// the nav's own resolved width reflect the space its caller gives it (rather than shrinking to
// content), which is what makes that container-type measurement meaningful. See packages/ui/DESIGN.md for
// why this is a container query and not a viewport media query.
const navBase = 'flex w-full @container';
// `list-none` drops the `<ul>`/`<li>` markers: styles.css ships without a reset, so the browser's list default would show them.
const listBase = 'flex flex-wrap items-center gap-1 list-none';
const ellipsisClass = 'inline-flex min-w-8 items-center justify-center px-1 text-text-muted';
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
  'data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[disabled]:border-transparent';
// Forced colors give the filled current page the border every other page has, so it takes a
// thicker one in `Highlight`, on the same `::before` that draws it.
const currentPageClass =
  'forced-colors:data-[current]:before:border-2 forced-colors:data-[current]:before:[border-color:Highlight]';
const rangeItemClass = 'hidden @sb-sm:list-item';
const compactItemClass = '@sb-sm:hidden';

/**
 * The generic Pagination primitive:
 *
 * ```ts
 * pagination({ page: 3, pageCount: 12, onPageChange: (p) => (page = p) });
 * pagination({ page: 1, pageCount: 3 }); // small pageCount — every page shown, no ellipsis
 * ```
 */
export function pagination(options: PaginationOptions): TemplateResult {
  const {
    class: extra,
    compactPageLabel = (p: number, count: number) => `Page ${p} of ${count}`,
    label = 'Pagination',
    nextLabel: nextLabelOption,
    nextText: nextTextOption,
    onPageChange,
    page,
    pageCount,
    pageLabel = (p: number) => `Page ${p}`,
    prevLabel: prevLabelOption,
    prevText: prevTextOption,
    siblingCount = 1,
    testId,
  } = options;

  const prevLabel = prevLabelOption ?? wordsOf(prevTextOption) ?? 'Previous page';
  const nextLabel = nextLabelOption ?? wordsOf(nextTextOption) ?? 'Next page';
  const prevText = prevTextOption ?? prevLabelOption ?? 'Previous';
  const nextText = nextTextOption ?? nextLabelOption ?? 'Next';
  const clampedPage = Math.min(Math.max(page, 1), Math.max(pageCount, 1));
  const isFirst = clampedPage <= 1;
  const isLast = clampedPage >= pageCount;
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
          @click=${isFirst ? nothing : () => onPageChange?.(clampedPage - 1)}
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
                  @click=${() => onPageChange?.(item)}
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
          @click=${isLast ? nothing : () => onPageChange?.(clampedPage + 1)}
        >
          ${nextText}
        </button>
      </li>
    </ul>
  </nav>`;
}

/** Detail of the `page-change` event of `<sb-pagination>`. */
export interface PaginationPageChangeDetail {
  /** The page the user chose, 1-based. */
  readonly page: number;
}

/**
 * `<sb-pagination>`: {@link pagination} as an element. When the user chooses a page it calls
 * `configuration.onPageChange` and dispatches `page-change`; the page shown stays
 * `configuration.page` until the host sets a new configuration.
 */
export class PaginationElement extends TemplateElement<PaginationOptions> {
  protected template(configuration: PaginationOptions): TemplateResult {
    return pagination({ ...configuration, onPageChange: this.#choose });
  }

  readonly #choose = (page: number): void => {
    this.configuration?.onPageChange?.(page);
    this.dispatchEvent(
      new CustomEvent<PaginationPageChangeDetail>('page-change', {
        bubbles: true,
        composed: true,
        detail: { page },
      })
    );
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

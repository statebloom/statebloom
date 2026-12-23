// Data List primitive: a stateless lit-html template function, `dataList(opts) => TemplateResult`,
// rendering caller-owned `items` as a native `<dl>` (the closest analog is Radix Themes'
// `DataList`). Design reasoning: packages/ui/DESIGN.md, "data-list.ts".
//
// Rules:
//   - Each item renders one `<dt>` and one `<dd>` per value, all direct children of the `<dl>`. No
//     `<div>` group wrappers: they would need `display: contents` to stay in the grid.
//   - Layout: one column by default, two (`max-content 1fr`) from a `26rem` container width, the
//     threshold `pagination.ts` uses. A container query, never a viewport breakpoint.
//   - No tone axis, no `aria-live`, no interactive controls of its own.
//   - No `h-*` on a text-bearing node (SC 1.4.12). The UA margins of `<dl>`/`<dd>` are reset to `m-0`.
import {
  defineElement,
  html,
  nothing,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view/view';
import { cn } from './cn.js';
import { contentOption, type ElementContent, TemplateElement } from './configuration-element.js';

/** One term/value pair in a `dataList()`. */
export interface DataListItem {
  /**
   * The term's visible and accessible label accepts only plain text. `TemplateResult` is unsupported
   * because a data-list term is never more than a name/title, the same reasoning
   * `breadcrumb.ts`'s `BreadcrumbItem.label` gives for its own crumb labels.
   */
  readonly term: string;
  /**
   * One or more values for this term, each rendered as its own `<dd>` immediately following the shared
   * `<dt>`, the textbook multi-value `<dl>` case (e.g. more than one phone number). Plain strings are
   * the common case; a `TemplateResult` is accepted for a value that needs richer content (e.g. a link
   * or a badge).
   */
  readonly values: readonly (TemplateResult | string)[];
}

/** Options for `dataList()`. */
export interface DataListOptions {
  /**
   * Escape-hatch extra classes: the override contract (§2/§9). Merged last through `cn` onto the
   * `<dl>`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility deterministically
   * wins.
   */
  readonly class?: string;
  /** The ordered term/value pairs. An empty array renders a valid, empty `<dl>`. */
  readonly items: readonly DataListItem[];
  /** Passthrough to `data-testid`, the codebase-wide E2E/unit selector hook. */
  readonly testId?: string;
}

// `@container` (Tailwind v4) sets `container-type: inline-size` on a wrapper `<div>`, so the
// `@sb-sm:` variants on the `<dl>` below respond to the space the caller gives this primitive,
// not the viewport (design_system_authoring.md §2.4); `26rem` is `pagination.ts`'s threshold. A
// container query matches only descendants of the container, so the container must not be the `<dl>`
// itself (as in `item.ts`).
const wrapperClass = '@container';
const dlBase = 'm-0 grid grid-cols-1 gap-x-6 gap-y-2 @sb-sm:grid-cols-[max-content_1fr]';
// `print:break-inside-avoid` on every `<dt>`/`<dd>`: a term or value is never split across printed
// pages (the rows are direct grid children, so each cell is the unit that can be kept whole).
// `print:break-after-avoid` on the `<dt>` keeps a term on the same page as its first value.
const dtClass =
  'text-sm font-medium text-text-muted print:break-inside-avoid print:break-after-avoid @sb-sm:col-start-1';
const ddClass = 'm-0 text-sm text-app-fg print:break-inside-avoid @sb-sm:col-start-2';

/** Compose the resolved class string for the `<dl>` (exported for callers and tests). */
export function dataListClass(options: Pick<DataListOptions, 'class'>): string {
  // `extra` last so `cn` resolves conflicts for the consumer once `@statebloom/ui/merge`
  // is loaded (override contract, §2/§9).
  return cn(dlBase, options.class);
}

/**
 * The generic Data List primitive, a styled key/value definition list:
 *
 * ```ts
 * dataList({
 *   items: [
 *     { term: 'Status', values: ['Active'] },
 *     { term: 'Owner', values: ['Ada Lovelace'] },
 *     { term: 'Phone', values: ['+1 555-0100', '+1 555-0101'] },
 *   ],
 * });
 * ```
 */
export function dataList(options: DataListOptions): TemplateResult {
  const { items, testId } = options;
  return html`<div class=${wrapperClass}>
    <dl class=${dataListClass(options)} data-testid=${testId ?? nothing}>
      ${items.map(
        (item) =>
          html`<dt class=${dtClass}>${item.term}</dt>
            ${item.values.map((value) => html`<dd class=${ddClass}>${value}</dd>`)}`
      )}
    </dl>
  </div>`;
}

/** One term and its values in `<sb-data-list>`: {@link DataListItem} whose values can also be DOM
 * elements. */
export interface DataListElementItem extends Omit<DataListItem, 'values'> {
  readonly values: readonly ElementContent[];
}

/** Configuration for `<sb-data-list>`. */
export interface DataListConfiguration extends Omit<DataListOptions, 'items'> {
  /** The ordered term/value pairs. An empty array renders a valid, empty `<dl>`. */
  readonly items: readonly DataListElementItem[];
}

/** `<sb-data-list>`: {@link dataList} as an element. */
export class DataListElement extends TemplateElement<DataListConfiguration> {
  protected template(configuration: DataListConfiguration): TemplateResult {
    return dataList({
      ...configuration,
      items: configuration.items.map(({ term, values }) => ({
        term,
        values: values.map(contentOption),
      })),
    });
  }
}

/** StateBloom's default tag for the data list (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link defineDataList} to register under another. */
export const DATA_LIST_DEFAULT_TAG = 'sb-data-list';

/**
 * Register {@link DataListElement} under `tag` (default {@link DATA_LIST_DEFAULT_TAG}). Registration is
 * caller-invoked, so importing this module has no side effect, and idempotent via `defineElement`.
 */
export function defineDataList(tag: `${string}-${string}` = resolveTag('data-list')): void {
  defineElement(tag, DataListElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-data-list': DataListElement;
  }
}

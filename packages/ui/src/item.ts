// Item primitive: a stateless lit-html template function, `item(opts) => TemplateResult`, for the
// generic list row: an icon box, a leading text block and optional trailing actions, stacked when
// narrow and horizontal when wide (the closest analog is shadcn's `Item`). Design reasoning:
// packages/ui/DESIGN.md, "item.ts". Headings: packages/ui/README.md, "Headings in `emptyState` and
// `item`".
//
// Rules:
//   - Container-query note: the row responds to its container, never the viewport.
//     `itemContainerClass` (`@container`) is on the root and `itemRowClass` (`@sb-lg:`, the
//     `md:` width) on a child, because a container query never applies to its own container. So
//     `class` reaches the root box, not the row's shape.
//   - `container-type: inline-size` does not contain `position: fixed` descendants, so an
//     `AnchorController` overlay opened inside an Item is not shifted or clipped.
//   - Layout only: no border, background, padding or tone (those are `card()`'s). No tone axis, so
//     no `TONE_FORCED_COLORS_CLASS`.
//   - The root is a `<div>`, never an `<li>`; a caller in a list adds its own `<li>`.
//   - `title`/`description` take `string | TemplateResult`; there is no heading-level option.
//   - No `h-*` on a text-bearing node (SC 1.4.12).
//   - No arbitrary `data-*` passthrough: only `class` and `testId`. A caller needing more wraps
//     `item()` in a plain div.
import {
  defineElement,
  html,
  nothing,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view/view';
import { cn } from './cn.js';
import {
  contentOption,
  contentTemplate,
  type ElementContent,
  TemplateElement,
} from './configuration-element.js';

/** Options for `item()`. */
export interface ItemOptions {
  /** Trailing content, e.g. a badge + an edit button. Laid out `justify-end` once item's own
   * container (not the viewport) clears 48rem. */
  readonly actions?: TemplateResult;
  /**
   * Escape-hatch extra classes: **the override contract** (§2/§9). Merged last through `cn`. Once
   * `@statebloom/ui/merge` is loaded, a conflicting consumer utility deterministically beats the
   * primitive's own default. Also how a call site that is the outermost row node (no separate
   * surface wrapper) adds its own padding/hover-background, e.g. `item({ class: 'p-4
   * hover:bg-surface-muted transition-colors', ... })`.
   */
  readonly class?: string;
  /** Secondary content under the title: a string (rendered as a muted paragraph) or the caller's own
   * markup, e.g. a description `<p>` or a metadata row. */
  readonly description?: string | TemplateResult;
  /** A leading icon/avatar. Wrapped in the shared icon box
   * (`p-2 bg-surface-muted rounded-surface shrink-0`). */
  readonly media?: TemplateResult;
  readonly testId?: string;
  /** The row's primary line: a string (rendered as a non-heading title line), or a `TemplateResult`
   * when the caller needs a heading at the level its outline requires. */
  readonly title: string | TemplateResult;
}

// `@container` (Tailwind v4) sets `container-type: inline-size` on item's own root. See the file
// header's container-query note for why this must be a separate class string from the row shape
// below rather than joined into one (the self-query limitation).
const itemContainerClass = '@container';
// The queryable descendant: stacked by default, horizontal once the root's measured inline size
// clears 48rem (Tailwind's `md:` width; see the file header).
const itemRowClass = 'flex flex-col @sb-lg:flex-row @sb-lg:items-center justify-between gap-4';
const itemLeadingClass = 'flex items-start gap-4 min-w-0';
const itemMediaClass = 'p-2 bg-surface-muted rounded-surface shrink-0';
const itemTextStackClass = 'min-w-0';
const itemActionsClass = 'flex items-center justify-between @sb-lg:justify-end gap-6 shrink-0';
const itemTitleClass = 'font-semibold text-app-fg break-words';
const itemDescriptionClass = 'text-sm text-text-muted';

/**
 * Compose the resolved class string for item's own root box (exported for callers and tests). This
 * is the container-establishing box only (`@container` plus the caller's override). The row's
 * flex shape lives on a separate queryable descendant (see the file header).
 */
export function itemClass(options: ItemOptions): string {
  const { class: extra } = options;
  // `extra` last so `cn` resolves conflicts for the consumer once `@statebloom/ui/merge`
  // is loaded (override contract, §2/§9).
  return cn(itemContainerClass, extra);
}

/**
 * The generic Item primitive, a headless list-row shape. Options-first (§3):
 *
 * ```ts
 * item({
 *   media: icon('Contact', { size: 'md', class: 'text-text-muted' }),
 *   title: html`<h3 class="font-semibold text-app-fg break-words">${discipline.name}</h3>`,
 *   description: html`<p class="text-sm text-text-muted line-clamp-1">${discipline.description}</p>`,
 *   actions: html`${badge}${editButton}`,
 * });
 * ```
 */
export function item(options: ItemOptions): TemplateResult {
  const { media, title, description, actions, testId } = options;
  return html`<div class=${itemClass(options)} data-testid=${testId ?? nothing}>
    <div class=${itemRowClass}>
      <div class=${itemLeadingClass}>
        ${media ? html`<div class=${itemMediaClass}>${media}</div>` : nothing}
        <div class=${itemTextStackClass}>
          ${typeof title === 'string' ? html`<p class=${itemTitleClass}>${title}</p>` : title}
          ${
            typeof description === 'string'
              ? html`<p class=${itemDescriptionClass}>${description}</p>`
              : (description ?? nothing)
          }
        </div>
      </div>
      ${actions ? html`<div class=${itemActionsClass}>${actions}</div>` : nothing}
    </div>
  </div>`;
}

/** Configuration for `<sb-item>`: the options of {@link item}, whose regions can also be DOM
 * elements. */
export interface ItemConfiguration extends Omit<
  ItemOptions,
  'actions' | 'description' | 'media' | 'title'
> {
  /** Trailing content, e.g. an edit button. */
  readonly actions?: ElementContent;
  /** Secondary content under the title; a string renders as a muted paragraph. */
  readonly description?: ElementContent;
  /** A leading icon or avatar, shown in a muted box. */
  readonly media?: ElementContent;
  /** The row's primary line; a string renders as a non-heading title line. Pass a heading element
   * when the page outline needs one. */
  readonly title: ElementContent;
}

/** `<sb-item>`: {@link item} as an element. */
export class ItemElement extends TemplateElement<ItemConfiguration> {
  protected template(configuration: ItemConfiguration): TemplateResult {
    const { actions, description, media, title, ...options } = configuration;
    return item({
      ...options,
      ...(actions ? { actions: contentTemplate(actions) } : {}),
      ...(description ? { description: contentOption(description) } : {}),
      ...(media ? { media: contentTemplate(media) } : {}),
      title: contentOption(title),
    });
  }
}

/** StateBloom's default tag for the item (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link defineItem} to register under another. */
export const ITEM_DEFAULT_TAG = 'sb-item';

/**
 * Register {@link ItemElement} under `tag` (default {@link ITEM_DEFAULT_TAG}). Registration is
 * caller-invoked, so importing this module has no side effect, and idempotent via `defineElement`.
 */
export function defineItem(tag: `${string}-${string}` = resolveTag('item')): void {
  defineElement(tag, ItemElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-item': ItemElement;
  }
}

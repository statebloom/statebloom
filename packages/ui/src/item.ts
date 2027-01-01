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
//   - `heading`/`description` take text, a template or a DOM element; there is no heading-level
//     option.
//   - No `h-*` on a text-bearing node (SC 1.4.12).
//   - No arbitrary `data-*` passthrough: only `class` and `testId`. A caller needing more wraps
//     `item()` in a plain div.
import {
  type Additions,
  declaredElement,
  declareElement,
  type ElementContent,
  type FactoryOptions,
} from '@statebloom/view/element';
import {
  defineElement,
  html,
  nothing,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view';
import { cn } from './cn.js';

/** What `<sb-item>` takes: its attributes, its properties and the shared options of `item()`. */
export const itemDeclaration = /* @__PURE__ */ declareElement({
  display: 'sb:contents',
  props: {
    /** The row's primary line: text renders as a non-heading title line. Through the property, pass
     * a heading element or template when the page outline needs one. */
    heading: { type: 'string', rich: true },
    /** Secondary content under the title: text renders as a muted paragraph. The property also
     * takes a template or a DOM element. */
    description: { type: 'string', rich: true },
  },
  properties: {
    /** A leading icon or avatar, shown in a muted box. */
    media: undefined as ElementContent | undefined,
    /** Trailing content, such as a badge and an edit button. Laid out `justify-end` once the item's
     * own container (not the viewport) clears 48rem. */
    actions: undefined as ElementContent | undefined,
  },
  required: ['heading'],
  rootClass: true,
  control: {
    authored: '[data-item-heading]',
    markup: '<p data-item-heading>…</p>',
    native: ['heading', 'description'],
    rendered: '[data-item-actions] > *',
  },
});

/** Options for `item()`. */
export interface ItemOptions extends FactoryOptions<typeof itemDeclaration> {
  /**
   * Escape-hatch extra classes: **the override contract** (§2/§9). Merged last through `cn`. Once
   * `@statebloom/ui/merge` is loaded, a conflicting consumer utility deterministically beats the
   * primitive's own default. Also how a call site that is the outermost row node (no separate
   * surface wrapper) adds its own padding/hover-background, e.g. `item({ class: 'p-4
   * hover:bg-surface-muted transition-colors', ... })`.
   */
  readonly class?: string | undefined;
}

// `@container` (Tailwind v4) sets `container-type: inline-size` on item's own root. See the file
// header's container-query note for why this must be a separate class string from the row shape
// below rather than joined into one (the self-query limitation).
const itemContainerClass = 'sb:@container';
// The queryable descendant: stacked by default, horizontal once the root's measured inline size
// clears 48rem (Tailwind's `md:` width; see the file header).
const itemRowClass =
  'sb:flex sb:flex-col sb:@sb-lg:flex-row sb:@sb-lg:items-center sb:justify-between sb:gap-4';
const itemLeadingClass = 'sb:flex sb:items-start sb:gap-4 sb:min-w-0';
const itemMediaClass = 'sb:p-2 sb:bg-surface-muted sb:rounded-surface sb:shrink-0';
const itemTextStackClass = 'sb:min-w-0';
const itemActionsClass =
  'sb:flex sb:items-center sb:justify-between sb:@sb-lg:justify-end sb:gap-6 sb:shrink-0';
const itemTitleClass = 'sb:m-0 sb:font-semibold sb:text-app-fg sb:break-words';
const itemDescriptionClass = 'sb:m-0 sb:text-sm sb:text-text-muted';

/**
 * Compose the resolved class string for item's own root box (exported for callers and tests). This
 * is the container-establishing box only (`@container` plus the caller's override). The row's
 * flex shape lives on a separate queryable descendant (see the file header).
 */
export function itemClass(options: Pick<ItemOptions, 'class'> = {}): string {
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
 *   heading: html`<h3 class="font-semibold text-app-fg break-words">${discipline.name}</h3>`,
 *   description: html`<p class="text-sm text-text-muted line-clamp-1">${discipline.description}</p>`,
 *   actions: html`${badge}${editButton}`,
 * });
 * ```
 */
export function item(options: ItemOptions): TemplateResult {
  const { heading, testId, media, description, actions } = options;
  return html`<div class=${itemClass(options)} data-testid=${testId ?? nothing}>
    <div class=${itemRowClass}>
      <div class=${itemLeadingClass}>
        ${media ? html`<div class=${itemMediaClass}>${media}</div>` : nothing}
        <div class=${itemTextStackClass}>
          ${typeof heading === 'string' ? html`<p class=${itemTitleClass}>${heading}</p>` : heading}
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

// The written form: the tag is a grid of the media, the text and the actions, with no box around a
// column. On a narrow screen the actions take a row of their own under the text.
const writtenBase =
  'sb:[&:not([hidden])]:grid sb:grid-cols-[auto_minmax(0,1fr)_auto] sb:items-start sb:[&>*]:col-start-2 sb:[&>[data-item-media]]:me-4 sb:[&>[data-item-actions]]:md:ms-4 sb:[&>[data-item-media]]:col-start-1 sb:[&>[data-item-media]]:row-span-2 sb:[&>[data-item-media]]:row-start-1 sb:[&>[data-item-media]]:p-2 sb:[&>[data-item-media]]:bg-surface-muted sb:[&>[data-item-media]]:rounded-surface sb:[&>[data-item-heading]]:m-0 sb:[&>[data-item-heading]]:font-semibold sb:[&>[data-item-heading]]:text-app-fg sb:[&>[data-item-heading]]:break-words sb:[&>[data-item-description]]:m-0 sb:[&>[data-item-description]]:text-sm sb:[&>[data-item-description]]:text-text-muted sb:[&>[data-item-actions]]:flex sb:[&>[data-item-actions]]:items-center sb:[&>[data-item-actions]]:gap-6 sb:md:[&>[data-item-actions]]:col-start-3 sb:md:[&>[data-item-actions]]:row-span-2 sb:md:[&>[data-item-actions]]:row-start-1 sb:md:[&>[data-item-actions]]:self-center';

/** `<sb-item>`: {@link item} as an element. */
export class ItemElement extends /* @__PURE__ */ declaredElement(itemDeclaration) {
  protected override decorateTag(): Additions {
    if (this.control === null) return {};
    return {
      attributes: { 'data-testid': this.testId },
      class: cn(writtenBase, this.rootClass),
    };
  }

  protected override template(): TemplateResult {
    return item({
      actions: this.actions,
      class: this.rootClass,
      description: this.description,
      heading: this.heading!,
      media: this.media,
      testId: this.testId,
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

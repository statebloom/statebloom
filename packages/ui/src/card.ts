// Card primitive. A stateless lit-html template function (D2, §3):
// `card(opts, ...children) => TemplateResult`. A surface container (border + background + elevation)
// carrying the industry-norm `tone`/`size` axes of the §1 naming spine (`size` on the 4px spacing
// rhythm) and emitting `@theme`-bridged utilities. No domain concepts, no interactive state (so no
// `data-*` per ADR-0008: a Card has no UI state of its own).
//
// Arbitrary attribute passthrough: unlike React's `{...rest}`, lit-html has no attribute spread at
// the `@statebloom/view` boundary (only `html`/`nothing`/`render` are re-exported; a spread/`ref`
// directive is not), so Card accepts the common typed passthroughs (`class`, `testId`) rather than an
// arbitrary `data-*` map. A call site that needs extra domain data-attributes on the same node wraps
// the card in a plain (visually transparent) element carrying them.
//
// Regions are the card's own children with a hook attribute (`data-card-media`, `-header`, `-body`,
// `-footer`), which `<sb-card>` neither moves nor wraps (ADR-0041 §4), so the card styles them from its
// own classes. The card itself never clips: that would cut the focus ring of a control in it.
import {
  type Additions,
  declaredElement,
  declareElement,
  type ElementOptions,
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
import { TONE_FORCED_COLORS_CLASS } from './tone-forced-colors.js';

/** What `<sb-card>` takes: its attributes and the shared options of `card()`. */
export const cardDeclaration = /* @__PURE__ */ declareElement({
  children: 'content',
  display: 'sb:block',
  props: {
    /** The padding. */
    size: { type: ['sm', 'md', 'lg'], default: 'md' },
    /** Semantic intent. */
    tone: { type: ['neutral', 'info', 'success', 'warning', 'destructive'], default: 'neutral' },
  },
});

/** Semantic intent: the industry-norm tone set (§1). */
export type CardTone = ElementOptions<typeof cardDeclaration>['tone'];
/** One size scale everywhere (§1); same vocabulary as `ButtonSize` (button.ts). */
export type CardSize = ElementOptions<typeof cardDeclaration>['size'];

/** Options for `card()`. */
export interface CardOptions extends FactoryOptions<typeof cardDeclaration> {
  /**
   * Escape-hatch extra classes: **the override contract** (§2/§9). Merged last through `cn`. Once
   * `@statebloom/ui/merge` is loaded, a conflicting consumer utility deterministically beats the
   * primitive's own default (`card({ class: 'shadow-none' })` drops the `shadow-raised` default;
   * `card({ size: 'lg', class: 'p-0' })` drops the `size` default's padding the same way).
   */
  readonly class?: string | undefined;
  /** Content under the children, below a line. */
  readonly footer?: unknown;
  /** Content above the children, such as the title. */
  readonly header?: unknown;
  /** Content above the header: an image or video, which reaches the edges of the card. */
  readonly media?: unknown;
}

// `print:break-inside-avoid`: a card is never split across printed pages.
const cardBase = 'sb:rounded-surface sb:border sb:shadow-raised sb:print:break-inside-avoid';

// A card with a region has no padding of its own: each region but the media has the card's instead.
const cardRegions = [
  'sb:[&:has(>[data-card-media],>[data-card-header],>[data-card-body],>[data-card-footer])]:p-0',
  'sb:[&>:is([data-card-media],[data-card-header],[data-card-body],[data-card-footer])]:m-0 sb:[&>:is([data-card-media],[data-card-header],[data-card-body],[data-card-footer])]:box-border',
  // The media reaches the edges. It is clipped to the corners it touches, except while something in it
  // has the focus, whose ring reaches outside of it.
  'sb:[&>[data-card-media]:not([hidden])]:block',
  'sb:[&>[data-card-media]:not(:has(:focus-visible))]:overflow-clip',
  'sb:[&>[data-card-media]:first-child]:rounded-t-[inherit]',
  'sb:[&>[data-card-media]:last-child]:rounded-b-[inherit]',
  // An `img` or `video` that is the region or is in it.
  'sb:[&>[data-card-media]:is(img,video),&>[data-card-media]_:is(img,video)]:block',
  'sb:[&>[data-card-media]:is(img,video),&>[data-card-media]_:is(img,video)]:h-auto',
  'sb:[&>[data-card-media]:is(img,video),&>[data-card-media]_:is(img,video)]:w-full',
  'sb:[&>[data-card-header]+[data-card-body]]:pt-0',
  // The line takes the color of the card's border, also in forced colors.
  'sb:[&>[data-card-footer]]:border-t sb:[&>[data-card-footer]]:[border-top-color:inherit]',
].join(' ');

// size → padding, all on the existing 4px spacing rhythm (`--spacing: 0.25rem`).
const cardSizes: Record<CardSize, string> = {
  sm: 'sb:p-3 sb:[&>:is([data-card-header],[data-card-body],[data-card-footer])]:p-3', // 12px
  md: 'sb:p-4 sb:[&>:is([data-card-header],[data-card-body],[data-card-footer])]:p-4', // 16px
  lg: 'sb:p-6 sb:[&>:is([data-card-header],[data-card-body],[data-card-footer])]:p-6', // 24px
};

// The underline that tells some tones apart without colour reaches a button in a flex row, where it looks
// like a link. A card with a footer has it on its other regions instead. The footer keeps the `display` of
// the page, so it is no inline box to stop the underline, as `callout()` has.
const cardUnderline =
  'sb:forced-colors:[&:has(>[data-card-footer])]:no-underline sb:forced-colors:[&:has(>[data-card-footer])>:not([data-card-footer])]:underline sb:print:[&:has(>[data-card-footer])]:no-underline sb:print:[&:has(>[data-card-footer])>:not([data-card-footer])]:underline';

// tone → border/background/text. `neutral` is the plain surface card: a card with no semantic
// intent should look like plain surface, not a tinted one, so it has no dedicated colour family.
// `info` and the status tones each use their own dedicated `-soft` family
// (`info-soft`/`info-soft-border`/`info-soft-text`). No new tokens are defined here.
// `TONE_FORCED_COLORS_CLASS` (see `tone-forced-colors.ts`) appends a `forced-colors:`
// border-style/decoration combination per tone, the channel that still distinguishes tones once
// forced-colors mode replaces every `-soft*`/`border`/`bg-surface` color above with system colors.
// `neutral` keeps the plain `border-solid` baseline (no decoration), the same "no particular status"
// stance the un-forced palette takes for it (see above).
const cardTones: Record<CardTone, string> = {
  neutral: `sb:border-border sb:bg-surface sb:text-app-fg ${TONE_FORCED_COLORS_CLASS.neutral}`,
  info: `sb:border-info-soft-border sb:bg-info-soft sb:text-info-soft-text ${TONE_FORCED_COLORS_CLASS.info} ${cardUnderline}`,
  success: `sb:border-success-soft-border sb:bg-success-soft sb:text-success-soft-text ${TONE_FORCED_COLORS_CLASS.success}`,
  warning: `sb:border-warning-soft-border sb:bg-warning-soft sb:text-warning-soft-text ${TONE_FORCED_COLORS_CLASS.warning} ${cardUnderline}`,
  destructive: `sb:border-destructive-soft-border sb:bg-destructive-soft sb:text-destructive-soft-text ${TONE_FORCED_COLORS_CLASS.destructive} ${cardUnderline}`,
};

/** Compose the resolved class string for a card (exported for callers and tests). */
export function cardClass(options: CardOptions = {}): string {
  const { tone = 'neutral', size = 'md', class: extra } = options;
  // `extra` last so `cn` resolves conflicts for the consumer once `@statebloom/ui/merge`
  // is loaded (override contract, §2/§9).
  return cn(cardBase, cardRegions, cardSizes[size], cardTones[tone], extra);
}

/** Whether `region` shows anything, so that a card can take `canEdit && actions`. */
const has = (region: unknown): boolean =>
  region === 0 || (Boolean(region) && region !== true && region !== nothing);

/**
 * The generic Card primitive. Options-first, content-last (§3):
 *
 * ```ts
 * card({ tone: 'neutral' }, html`<h3 class="text-base font-semibold">Title</h3>`);
 * card({ size: 'sm' }, 'Compact surface');
 * card({ media: html`<img src=${photo} alt="" />`, footer: button({}, 'Open') }, 'Riverside Tower');
 * ```
 *
 * With `media`, `header` or `footer`, each is wrapped in an element with the hook of its region, and
 * the children are the body. `undefined`, `null`, `''`, `nothing` and booleans give no region.
 */
export function card(options: CardOptions = {}, ...children: unknown[]): TemplateResult {
  const { footer, header, media, testId } = options;
  const content =
    has(media) || has(header) || has(footer)
      ? [
          has(media) ? html`<div data-card-media>${media}</div>` : nothing,
          has(header) ? html`<div data-card-header>${header}</div>` : nothing,
          children.some(has) ? html`<div data-card-body>${children}</div>` : nothing,
          has(footer) ? html`<div data-card-footer>${footer}</div>` : nothing,
        ]
      : children;
  return html`<div class=${cardClass(options)} data-testid=${testId ?? nothing}>${content}</div>`;
}

/**
 * `<sb-card>`: {@link card} as an element. The tag itself is the card and its children belong to the
 * page, which can add, change and remove them at any time. Classes of your own go in its `class`
 * attribute.
 *
 * A child with `data-card-media`, `data-card-header`, `data-card-body` or `data-card-footer` is a
 * region. A card with a region has no padding of its own, so text belongs in a region too.
 */
export class CardElement extends /* @__PURE__ */ declaredElement(cardDeclaration) {
  protected override decorateTag(): Additions {
    return {
      attributes: { 'data-testid': this.testId },
      class: cardClass({ size: this.size, tone: this.tone }),
    };
  }
}

/** StateBloom's default tag for the card (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link defineCard} to register under another. */
export const CARD_DEFAULT_TAG = 'sb-card';

/**
 * Register {@link CardElement} under `tag` (default {@link CARD_DEFAULT_TAG}). Registration is
 * caller-invoked, so importing this module has no side effect, and idempotent via `defineElement`.
 */
export function defineCard(tag: `${string}-${string}` = resolveTag('card')): void {
  defineElement(tag, CardElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-card': CardElement;
  }
}

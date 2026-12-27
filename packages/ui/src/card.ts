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
} from '@statebloom/view/view';
import { cn } from './cn.js';
import { TONE_FORCED_COLORS_CLASS } from './tone-forced-colors.js';

/** What `<sb-card>` takes: its attributes and the shared options of `card()`. */
export const cardDeclaration = /* @__PURE__ */ declareElement({
  children: 'content',
  display: 'block',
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
}

// `print:break-inside-avoid`: a card is never split across printed pages.
const cardBase = 'rounded-surface border shadow-raised print:break-inside-avoid';

// size → padding, all on the existing 4px spacing rhythm (`--spacing: 0.25rem`).
const cardSizes: Record<CardSize, string> = {
  sm: 'p-3', // 12px
  md: 'p-4', // 16px
  lg: 'p-6', // 24px
};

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
  neutral: `border-border bg-surface text-app-fg ${TONE_FORCED_COLORS_CLASS.neutral}`,
  info: `border-info-soft-border bg-info-soft text-info-soft-text ${TONE_FORCED_COLORS_CLASS.info}`,
  success: `border-success-soft-border bg-success-soft text-success-soft-text ${TONE_FORCED_COLORS_CLASS.success}`,
  warning: `border-warning-soft-border bg-warning-soft text-warning-soft-text ${TONE_FORCED_COLORS_CLASS.warning}`,
  destructive: `border-destructive-soft-border bg-destructive-soft text-destructive-soft-text ${TONE_FORCED_COLORS_CLASS.destructive}`,
};

/** Compose the resolved class string for a card (exported for callers and tests). */
export function cardClass(options: CardOptions = {}): string {
  const { tone = 'neutral', size = 'md', class: extra } = options;
  // `extra` last so `cn` resolves conflicts for the consumer once `@statebloom/ui/merge`
  // is loaded (override contract, §2/§9).
  return cn(cardBase, cardSizes[size], cardTones[tone], extra);
}

/**
 * The generic Card primitive. Options-first, content-last (§3):
 *
 * ```ts
 * card({ tone: 'neutral' }, html`<h3 class="text-base font-semibold">Title</h3>`);
 * card({ size: 'sm' }, 'Compact surface');
 * ```
 */
export function card(options: CardOptions = {}, ...children: unknown[]): TemplateResult {
  // The type is written out because lit-analyzer cannot read the one derived from the declaration.
  const { testId }: { readonly testId?: string | undefined } = options;
  return html`<div class=${cardClass(options)} data-testid=${testId ?? nothing}>${children}</div>`;
}

/**
 * `<sb-card>`: {@link card} as an element. The tag itself is the card and its children belong to the
 * page, which can add, change and remove them at any time. Classes of your own go in its `class`
 * attribute.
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

// Radio Card: card-styled class strings for `@statebloom/view`'s headless `radio-group.ts`.
// `radioGroupCardClass()` styles the Root and `radioCardClass()` each `<sb-radio>`; a consumer
// applies them through `class`. The primitive ships no CSS by design, so this is a class-string
// module rather than a `variant` option, and `radio-group.ts` does not change. Design reasoning:
// packages/ui/DESIGN.md, "radio-card.ts".
//
// Rules:
//   - Structure / focus: `<sb-radio>` is the one interactive element and is the card itself. There
//     is no nesting, and `focus-visible:` applies to it directly.
//   - Selectors are `state-checked:`/`state-disabled:` (`:state(…)` from `ElementInternals.states`),
//     declared in packages/ui/variants.css; without that import these strings compile to nothing.
//   - The checked card's edge is twice as thick: the 1px border plus a 1px inset ring, so it does
//     not differ by colour alone (SC 1.4.1) and the content does not move.
//   - Forced colors, which drop the ring: `border-2` plus `[border-color:Highlight]` marks the checked card.
//   - Disabled: `state-disabled:text-text-muted`, never opacity, plus a dashed border, since muted text is
//     close to that of an enabled card in most themes (SC 1.4.1).
//   - No `h-*`. The Root grid has at most two columns and one below about `26rem`, without a
//     container query (a container query never matches its own container).
//   - There is no `--color-accent` token, so never `border-accent`; use
//     `border-[color:var(--sb-accent-strong)]`.
import { cn } from './cn.js';
import { TARGET_SIZE_MIN_BLOCK_CLASS } from './target-size.js';
import { TRANSITION_IN_USE_CLASS } from './transition.js';

/** Options for `radioGroupCard()`. */
export interface RadioGroupCardClassOptions {
  /**
   * Escape-hatch extra classes on the group's layout wrapper: the override contract (§2/§9). Merged
   * last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically wins.
   */
  readonly class?: string;
}

/** Options for `radioCard()`. */
export interface RadioCardClassOptions {
  /**
   * Escape-hatch extra classes on each card: the override contract (§2/§9). Merged last through
   * `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility deterministically
   * wins.
   */
  readonly class?: string;
}

/**
 * Layout classes for the `<sb-radio-group>` Root when its children use {@link radioCardClass}.
 * An intrinsically reflowing grid: one column by default, two once the group has room for two cards
 * of at least `12rem` (≈ the `26rem` threshold `data-list.ts`/`pagination.ts` use), so a row of cards
 * reflows instead of overflowing at narrow widths (SC 1.4.10). No container query: the group
 * element is the class target, and a container query never matches its own container.
 */
export function radioGroupCardClass(options: RadioGroupCardClassOptions = {}): string {
  return cn(
    'sb:grid sb:grid-cols-[repeat(auto-fit,minmax(max(12rem,calc((100%-0.75rem)/2)),1fr))] sb:gap-3',
    options.class
  );
}

/**
 * Card-look classes for a single `<sb-radio>`. Purely visual: it only selects off
 * `radio-group.ts`'s `:state(checked)`/`:state(disabled)` custom states and adds no attribute, no
 * listener, no focusable element. See this file's header for why the primitive needs no change.
 *
 * ```ts
 * html`<sb-radio-group class=${radioGroupCardClass()} name="plan">
 *   <sb-radio class=${radioCardClass()} value="free">Free</sb-radio>
 *   <sb-radio class=${radioCardClass()} value="pro">Pro</sb-radio>
 * </sb-radio-group>`
 * ```
 */
export function radioCardClass(options: RadioCardClassOptions = {}): string {
  return cn(
    `sb:inline-flex ${TARGET_SIZE_MIN_BLOCK_CLASS} sb:w-full sb:min-w-0 sb:cursor-pointer sb:items-start sb:rounded-surface sb:border sb:border-border sb:bg-surface sb:p-3 sb:text-start sb:text-sm sb:text-app-fg ${TRANSITION_IN_USE_CLASS} sb:focus-visible:outline-hidden sb:focus-visible:ring-focus sb:focus-visible:ring-focus-ring sb:focus-visible:ring-offset-2 sb:focus-visible:ring-offset-surface sb:state-checked:border-[color:var(--sb-accent-strong)] sb:state-checked:inset-ring sb:state-checked:inset-ring-[color:var(--sb-accent-strong)] sb:state-checked:bg-accent-soft sb:state-checked:font-medium sb:active:translate-y-px sb:state-disabled:cursor-not-allowed sb:state-disabled:active:translate-y-0 sb:state-disabled:border-dashed sb:state-disabled:text-text-muted sb:forced-colors:state-checked:border-2 sb:forced-colors:state-checked:[border-color:Highlight] sb:forced-colors:state-disabled:[color:GrayText]`,
    // The author's own control inside, in its `<label>` (ADR-0041 §4): the item looks as it does without one,
    // also before scripts load. The label takes the padding, so all of the item answers a press.
    `sb:has-[>label>input:focus-visible]:outline-hidden sb:has-[>label>input:focus-visible]:ring-focus sb:has-[>label>input:focus-visible]:ring-focus-ring sb:has-[>label>input:focus-visible]:ring-offset-2 sb:has-[>label>input:focus-visible]:ring-offset-surface sb:has-[>label>input:checked]:border-[color:var(--sb-accent-strong)] sb:has-[>label>input:checked]:inset-ring sb:has-[>label>input:checked]:inset-ring-[color:var(--sb-accent-strong)] sb:has-[>label>input:checked]:bg-accent-soft sb:has-[>label>input:checked]:font-medium sb:has-[>label>input:disabled]:cursor-not-allowed sb:has-[>label>input:disabled]:active:translate-y-0 sb:has-[>label>input:disabled]:border-dashed sb:has-[>label>input:disabled]:text-text-muted sb:forced-colors:has-[>label>input:checked]:border-2 sb:forced-colors:has-[>label>input:checked]:[border-color:Highlight] sb:forced-colors:has-[>label>input:disabled]:[color:GrayText] sb:has-[>label>input]:relative sb:has-[>label>input]:p-0 sb:[&>label:has(>input)]:flex sb:[&>label:has(>input)]:flex-1 sb:[&>label:has(>input)]:self-stretch sb:[&>label:has(>input)]:cursor-[inherit] sb:[&>label>input]:sr-only sb:[&>label:has(>input)]:items-start sb:[&>label:has(>input)]:p-3`,
    options.class
  );
}

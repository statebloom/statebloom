// The box, its label and its keys, for `<sb-checkbox>` and the boxes of `<sb-checkbox-group>`. Not part of
// the package's public exports. Design reasoning: packages/ui/DESIGN.md, "checkbox.ts".
//
// Rules:
//   - State: `data-state` is `checked|unchecked|indeterminate`; `aria-checked` mirrors it as
//     `true|false|mixed`.
//   - Indicator glyphs: CSS-drawn `aria-hidden` spans (a rotated two-border square, a bar), never inline
//     SVG. The state is never carried by a glyph alone.
//   - Card layout: the same button inside the `<label>`, so the whole card is the click target and there
//     is still one focusable element. The card also rings via `has-[:focus-visible]:`. Forced colors:
//     `border-2` plus `Highlight`. Disabled text uses `data-[disabled]:text-text-muted`, never opacity
//     on the card. No `h-*`; `w-full`/`min-w-0`.
import type { OutsideLabel } from '@statebloom/view/element';
import {
  html,
  ifDefined,
  nothing,
  type TemplateResult,
  visuallyHiddenClass,
} from '@statebloom/view';
import { cn } from './cn.js';
import { fieldLabel, requiredMarker } from './field-label.js';
import { submitImplicitly } from './implicit-submit.js';
import { TARGET_ROW_CLASS } from './target-size.js';
import { TRANSITION_IN_USE_CLASS } from './transition.js';

export type CheckboxState = 'checked' | 'indeterminate' | 'unchecked';

const boxShape =
  'sb:relative sb:inline-flex sb:h-5 sb:w-5 sb:shrink-0 sb:cursor-pointer sb:items-center sb:justify-center sb:rounded-control sb:border sb:p-0 sb:focus:outline-hidden sb:focus-visible:ring-focus sb:focus-visible:ring-focus-ring sb:focus-visible:ring-offset-2 sb:focus-visible:ring-offset-surface sb:enabled:active:translate-y-px sb:disabled:cursor-not-allowed sb:disabled:opacity-50';
const boxBase = `${boxShape} sb:transition-colors sb:duration-fast sb:ease-standard sb:data-[state=unchecked]:border-border-control sb:data-[state=unchecked]:bg-surface sb:data-[state=checked]:border-transparent sb:data-[state=checked]:bg-[color:var(--sb-accent-strong)] sb:data-[state=indeterminate]:border-transparent sb:data-[state=indeterminate]:bg-[color:var(--sb-accent-strong)] sb:data-[invalid]:data-[state=unchecked]:border-2 sb:data-[invalid]:data-[state=unchecked]:border-danger sb:forced-colors:data-[invalid]:data-[state=unchecked]:border-dashed`;
// The same box on a checkbox the author wrote: `:checked` and `:indeterminate` in place of `data-state`,
// and the glyphs below are the `::before` box, which every engine draws on a checkbox without its native
// appearance. The mixed state wins over `checked`, as it does in every browser's own checkbox.
/** Classes for an authored `<input type="checkbox">`. */
export const authoredBoxClass = `sb:m-0 sb:appearance-none ${boxShape} ${TRANSITION_IN_USE_CLASS} sb:border-border-control sb:bg-surface sb:checked:border-transparent sb:checked:bg-[color:var(--sb-accent-strong)] sb:indeterminate:border-transparent sb:indeterminate:bg-[color:var(--sb-accent-strong)] sb:data-[invalid]:[&:not(:checked,:indeterminate)]:border-2 sb:data-[invalid]:[&:not(:checked,:indeterminate)]:border-danger sb:forced-colors:data-[invalid]:[&:not(:checked,:indeterminate)]:border-dashed sb:not-indeterminate:checked:before:block sb:not-indeterminate:checked:before:h-2.5 sb:not-indeterminate:checked:before:w-1.5 sb:not-indeterminate:checked:before:-translate-y-0.5 sb:not-indeterminate:checked:before:rotate-45 sb:not-indeterminate:checked:before:border-b-2 sb:not-indeterminate:checked:before:border-r-2 sb:not-indeterminate:checked:before:border-[color:var(--sb-accent-contrast)] sb:indeterminate:before:block sb:indeterminate:before:h-0 sb:indeterminate:before:w-2.5 sb:indeterminate:before:border-t-2 sb:indeterminate:before:border-[color:var(--sb-accent-contrast)]`;

// A box without a visible label has no row to press, so with a coarse pointer it keeps the room of one.
const bareBoxClass =
  'sb:any-pointer-coarse:m-[calc((var(--sb-target-min,44px)-var(--spacing)*5)/2)]';

// Rotated two-border square → checkmark stroke; see the file header on indicator glyphs.
// RTL posture (design-system-authoring.md §5j): `border-b-2 border-r-2` is a deliberate physical
// exception and must not be logicalised to `border-e-2`. These borders are not layout; they are the
// checkmark glyph, and a checkmark is a direction-neutral symbol with the same shape in Arabic and
// Hebrew UIs as in English ones. `border-e-2` would mirror the tick into a backwards stroke under
// `dir=rtl`. The `-translate-y-0.5` optical recentre is block-axis and likewise unaffected by
// direction. The same holds for the `indeterminateMarkClass` bar below, which is symmetric anyway.
const checkMarkClass =
  'sb:block sb:h-2.5 sb:w-1.5 sb:-translate-y-0.5 sb:rotate-45 sb:border-b-2 sb:border-r-2 sb:border-[color:var(--sb-accent-contrast)]';
// Short bar → indeterminate dash. Drawn as a border, like the check mark: forced colors replace a
// background fill with the page colour, which would leave the box looking unchecked.
const indeterminateMarkClass =
  'sb:block sb:h-0 sb:w-2.5 sb:border-t-2 sb:border-[color:var(--sb-accent-contrast)]';

// The card layout's outer `<label>` classes. Rules: the file header's card layout note;
// reasoning: packages/ui/DESIGN.md (structure, focus, forced colors, disabled, no fixed height).
const cardClass =
  'sb:inline-flex sb:min-h-[var(--sb-target-min,24px)] sb:w-full sb:min-w-0 sb:cursor-pointer sb:items-start sb:gap-3 sb:rounded-surface sb:border sb:p-3 sb:text-start sb:transition-colors sb:duration-fast sb:ease-standard sb:has-[:focus-visible]:ring-focus sb:has-[:focus-visible]:ring-focus-ring sb:has-[:focus-visible]:ring-offset-2 sb:has-[:focus-visible]:ring-offset-surface sb:data-[state=unchecked]:border-border sb:data-[state=unchecked]:bg-surface sb:data-[state=checked]:border-[color:var(--sb-accent-strong)] sb:data-[state=checked]:bg-accent-soft sb:data-[state=indeterminate]:border-[color:var(--sb-accent-strong)] sb:data-[state=indeterminate]:bg-accent-soft sb:active:translate-y-px sb:data-[disabled]:cursor-not-allowed sb:data-[disabled]:active:translate-y-0 sb:forced-colors:data-[state=checked]:border-2 sb:forced-colors:data-[state=checked]:[border-color:Highlight] sb:forced-colors:data-[state=indeterminate]:border-2 sb:forced-colors:data-[state=indeterminate]:[border-color:Highlight]';
// The card's text span: `data-[disabled]:text-text-muted`, never opacity (see the file header).
const cardLabelTextClass =
  'sb:text-sm sb:font-medium sb:text-app-fg sb:data-[disabled]:text-text-muted';

/** What {@link checkboxMarkup} shows. */
export interface CheckboxView {
  readonly autofocus?: boolean;
  readonly class?: string | undefined;
  readonly describedBy?: string | undefined;
  readonly disabled: boolean;
  readonly hideLabel?: boolean;
  /** The id of the box. That of its label is built from it. */
  readonly id: string;
  readonly invalid?: boolean;
  readonly label: string | undefined;
  readonly labelledby?: string | undefined;
  readonly layout: 'card' | 'inline';
  readonly onKeydown: (event: KeyboardEvent) => void;
  readonly onToggle: () => void;
  /** The name from outside, for a box without a `label`. */
  readonly outside?: OutsideLabel | undefined;
  readonly required?: boolean;
  readonly state: CheckboxState;
  readonly testId?: string | undefined; // parse-once-exempt: the text of a DOM attribute
}

const ARIA_CHECKED = { checked: 'true', indeterminate: 'mixed', unchecked: 'false' } as const;

/** One box and its label. In the card layout `class` styles the card, and the box in the other. */
export function checkboxMarkup(view: CheckboxView): TemplateResult {
  const { disabled, id, invalid = false, label, outside, required = false, state } = view;
  const card = view.layout === 'card';
  const bare = label === undefined || view.hideLabel === true;
  const labelId = `${id}-label`;
  const box = html`<button
    aria-checked=${ARIA_CHECKED[state]}
    aria-describedby=${view.describedBy ?? nothing}
    aria-invalid=${ifDefined(invalid ? 'true' : undefined)}
    aria-label=${outside !== undefined && outside.ids === undefined ? outside.text : nothing}
    aria-labelledby=${view.labelledby ?? (label === undefined ? (outside?.ids ?? nothing) : labelId)}
    aria-required=${ifDefined(required ? 'true' : undefined)}
    class=${card ? boxBase : cn(boxBase, 'sb:self-center', bare && bareBoxClass, view.class)}
    data-state=${state}
    data-testid=${view.testId ?? nothing}
    ?autofocus=${view.autofocus ?? false}
    ?data-disabled=${disabled}
    ?data-invalid=${invalid}
    ?disabled=${disabled}
    id=${id}
    role="checkbox"
    type="button"
    @click=${view.onToggle}
    @keydown=${view.onKeydown}
  >
    ${
      state === 'unchecked'
        ? nothing
        : html`<span
            aria-hidden="true"
            class=${state === 'checked' ? checkMarkClass : indeterminateMarkClass}
          ></span>`
    }
  </button>`;
  if (card) {
    return html`<label
      class=${cn(cardClass, view.class)}
      ?data-disabled=${disabled}
      data-state=${state}
    >
      ${box}
      <span class=${cardLabelTextClass} ?data-disabled=${disabled} id=${labelId}
        >${label}${requiredMarker(required)}</span
      >
    </label>`;
  }
  return html`${
    label === undefined
      ? nothing
      : fieldLabel({
          class: view.hideLabel
            ? visuallyHiddenClass()
            : `sb:me-2 sb:self-center sb:text-sm sb:font-semibold sb:text-app-fg ${TARGET_ROW_CLASS}`,
          for: id,
          id: labelId,
          label,
          required,
        })
  }${box}`;
}

/**
 * The keys of a box in `form`. Space toggles, as in the APG checkbox pattern. Enter submits the form, as
 * on a native checkbox. Both are cancelled, or the button would click itself as well, and a held key
 * acts once.
 */
export function handleCheckboxKey(
  event: KeyboardEvent,
  toggle: () => void,
  form: HTMLFormElement | null
): void {
  const enter = event.key === 'Enter';
  if (!enter && event.key !== ' ' && event.key !== 'Spacebar') return;
  event.preventDefault();
  if (event.repeat) return;
  if (!enter) toggle();
  else if (!event.isComposing) submitImplicitly(form);
}

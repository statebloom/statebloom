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
import { TARGET_ROW_CLASS } from './target-size.js';
import { TRANSITION_IN_USE_CLASS } from './transition.js';

export type CheckboxState = 'checked' | 'indeterminate' | 'unchecked';

const boxShape =
  'relative inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-control border p-0 focus:outline-hidden focus-visible:ring-focus focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:opacity-50';
const boxBase = `${boxShape} transition-colors duration-fast ease-standard data-[state=unchecked]:border-border-control data-[state=unchecked]:bg-surface data-[state=checked]:border-transparent data-[state=checked]:bg-[color:var(--sb-accent-strong)] data-[state=indeterminate]:border-transparent data-[state=indeterminate]:bg-[color:var(--sb-accent-strong)] data-[invalid]:data-[state=unchecked]:border-2 data-[invalid]:data-[state=unchecked]:border-destructive forced-colors:data-[invalid]:data-[state=unchecked]:border-dashed`;
// The same box on a checkbox the author wrote: `:checked` and `:indeterminate` in place of `data-state`,
// and the glyphs below are the `::before` box, which every engine draws on a checkbox without its native
// appearance. The mixed state wins over `checked`, as it does in every browser's own checkbox.
/** Classes for an authored `<input type="checkbox">`. */
export const authoredBoxClass = `m-0 appearance-none ${boxShape} ${TRANSITION_IN_USE_CLASS} border-border-control bg-surface checked:border-transparent checked:bg-[color:var(--sb-accent-strong)] indeterminate:border-transparent indeterminate:bg-[color:var(--sb-accent-strong)] data-[invalid]:[&:not(:checked,:indeterminate)]:border-2 data-[invalid]:[&:not(:checked,:indeterminate)]:border-destructive forced-colors:data-[invalid]:[&:not(:checked,:indeterminate)]:border-dashed not-indeterminate:checked:before:block not-indeterminate:checked:before:h-2.5 not-indeterminate:checked:before:w-1.5 not-indeterminate:checked:before:-translate-y-0.5 not-indeterminate:checked:before:rotate-45 not-indeterminate:checked:before:border-b-2 not-indeterminate:checked:before:border-r-2 not-indeterminate:checked:before:border-[color:var(--sb-accent-contrast)] indeterminate:before:block indeterminate:before:h-0 indeterminate:before:w-2.5 indeterminate:before:border-t-2 indeterminate:before:border-[color:var(--sb-accent-contrast)]`;

// A box without a visible label has no row to press, so with a coarse pointer it keeps the room of one.
const bareBoxClass = 'any-pointer-coarse:m-[calc((var(--sb-target-min,44px)-var(--spacing)*5)/2)]';

// Rotated two-border square → checkmark stroke; see the file header on indicator glyphs.
// RTL posture (design_system_authoring.md §5j): `border-b-2 border-r-2` is a deliberate physical
// exception and must not be logicalised to `border-e-2`. These borders are not layout; they are the
// checkmark glyph, and a checkmark is a direction-neutral symbol with the same shape in Arabic and
// Hebrew UIs as in English ones. `border-e-2` would mirror the tick into a backwards stroke under
// `dir=rtl`. The `-translate-y-0.5` optical recentre is block-axis and likewise unaffected by
// direction. The same holds for the `indeterminateMarkClass` bar below, which is symmetric anyway.
const checkMarkClass =
  'block h-2.5 w-1.5 -translate-y-0.5 rotate-45 border-b-2 border-r-2 border-[color:var(--sb-accent-contrast)]';
// Short bar → indeterminate dash. Drawn as a border, like the check mark: forced colors replace a
// background fill with the page colour, which would leave the box looking unchecked.
const indeterminateMarkClass =
  'block h-0 w-2.5 border-t-2 border-[color:var(--sb-accent-contrast)]';

// The card layout's outer `<label>` classes. Rules: the file header's card layout note;
// reasoning: packages/ui/DESIGN.md (structure, focus, forced colors, disabled, no fixed height).
const cardClass =
  'inline-flex min-h-[var(--sb-target-min,24px)] w-full min-w-0 cursor-pointer items-start gap-3 rounded-surface border p-3 text-start transition-colors duration-fast ease-standard has-[:focus-visible]:ring-focus has-[:focus-visible]:ring-focus-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-surface data-[state=unchecked]:border-border data-[state=unchecked]:bg-surface data-[state=checked]:border-[color:var(--sb-accent-strong)] data-[state=checked]:bg-accent-soft data-[state=indeterminate]:border-[color:var(--sb-accent-strong)] data-[state=indeterminate]:bg-accent-soft data-[disabled]:cursor-not-allowed forced-colors:data-[state=checked]:border-2 forced-colors:data-[state=checked]:[border-color:Highlight] forced-colors:data-[state=indeterminate]:border-2 forced-colors:data-[state=indeterminate]:[border-color:Highlight]';
// The card's text span: `data-[disabled]:text-text-muted`, never opacity (see the file header).
const cardLabelTextClass = 'text-sm font-medium text-app-fg data-[disabled]:text-text-muted';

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
    class=${card ? boxBase : cn(boxBase, 'self-center', bare && bareBoxClass, view.class)}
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
            : `me-2 self-center text-sm font-semibold text-app-fg ${TARGET_ROW_CLASS}`,
          for: id,
          id: labelId,
          label,
          required,
        })
  }${box}`;
}

/**
 * Submit `form` through its default button, as Enter in a native control does: the first submit button in
 * the tree. The click does nothing on a disabled button, and a loading one cancels it.
 */
function submitImplicitly(form: HTMLFormElement): void {
  const root = form.getRootNode() as Document | ShadowRoot;
  // Not `form.elements`, which leaves out an image button.
  const submitter = [
    ...root.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input'),
  ].find(({ form: owner, type }) => owner === form && (type === 'submit' || type === 'image'));
  if (submitter === undefined) form.requestSubmit();
  else submitter.click();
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
  else if (!event.isComposing && form !== null) submitImplicitly(form);
}

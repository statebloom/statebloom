// Button primitive: a stateless lit-html template function,
// `button(opts, ...children) => TemplateResult` (options first, content last). It carries only the
// `variant`/`size`/`tone` axes and emits `@theme`-bridged utilities. Design reasoning:
// packages/ui/DESIGN.md, "button.ts".
//
// `<sb-button>` is declared at the end of the file (`buttonDeclaration`). It styles a native button the
// author wrote inside it, or renders this template from its attributes (ADR-0041 §4).
//
// Rules:
//   - State: `disabled` is the native attribute only; Button emits no `data-*` state (ADR-0008).
//   - Loading: `aria-busy="true"` + `aria-disabled="true"` + `pointer-events-none`/`cursor-wait`,
//     and the `@click` binding is guarded. It never sets native `disabled`, so the button stays
//     full-opacity and focusable. The children stay in the DOM at `opacity-0` (no layout shift)
//     under a `border-current` spinner span: not `./spinner`, not inline SVG.
//   - Event channel: `on` plus the name of a real DOM event (`onClick`, `onKeydown`), and the handler
//     receives that event. It is a curated set of static bindings (click, dblclick, keydown, keyup,
//     pointerdown, pointerup, focus, blur); to add one, extend `ButtonEventName` and add one binding.
//   - Guard parity: `click`/`dblclick` never fire while loading or disabled. `keydown`/`keyup`/
//     `focus`/`blur` are not loading-guarded; `pointer-events-none` blocks `pointerdown`/`pointerup`.
//   - Scope: callbacks on sibling factories (`onInput`, `onChange`, `onPageChange`) pass the value
//     first and the event second.
//   - Icons are ordinary children: `button(opts, icon('Download', { size: 'sm' }), 'Export')`.
//     There is no `leadingIcon`/`trailingIcon`; `buttonBase` carries `gap-2`. Use `size: 'sm'` icons.
import {
  type ControlAdditions,
  declaredElement,
  declareElement,
  type ElementOptions,
  type FactoryOptions,
  setCheckedAttribute,
} from '@statebloom/view/element';
import {
  defineElement,
  html,
  ifDefined,
  nothing,
  ref,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view';
import { cn } from './cn.js';
import { CONTROL_MIN_BLOCK_CLASS } from './control-size.js';

/** What `<sb-button>` takes: its attributes, its properties and the shared options of `button()`. */
export const buttonDeclaration = /* @__PURE__ */ declareElement({
  display: 'sb:contents',
  props: {
    /** The text of the button. */
    label: { type: 'string' },
    /** Visual weight. */
    variant: { type: ['primary', 'outline', 'ghost', 'subtle'], default: 'primary' },
    /** Semantic intent. `accent` for the `primary` variant and `neutral` for the others when unset. */
    tone: { type: ['accent', 'neutral', 'info', 'success', 'warning', 'destructive'] },
    size: { type: ['sm', 'md', 'lg'], default: 'md' },
    /** The native `type`. */
    type: { type: ['button', 'submit', 'reset'], default: 'button' },
    /** The native `name`: with `type="submit"` and `value`, part of what the form submits when this
     * button is the submitter. */
    name: { type: 'string', reflect: true },
    /** The native `value`; see `name`. */
    value: { type: 'string' },
    disabled: { default: false, reflect: true },
    /** Busy: shows a spinner over the content and stops activation. The button keeps its size, its
     * colours and focus, so it is not natively disabled. */
    loading: false,
  },
  events: { click: 'native' },
  required: ['label'],
  rootClass: true,
  tagAttributes: [
    /** The id of the form the button belongs to, when it is outside of it. */
    'form',
  ],
  control: {
    authored: 'button, a[href]',
    markup: '<button type="button">…</button>',
    native: ['type', 'name', 'value', 'disabled'],
    rendered: 'button',
  },
});

/** Visual weight: the §1 naming-spine vocabulary, identical words across every primitive. */
export type ButtonVariant = ElementOptions<typeof buttonDeclaration>['variant'];
/** One size scale everywhere (§1). */
export type ButtonSize = ElementOptions<typeof buttonDeclaration>['size'];
/** Semantic intent: the **industry-norm** tone set (§1) plus `accent`, the theme's brand colour;
 * app-specific accents are excluded. */
export type ButtonTone = NonNullable<ElementOptions<typeof buttonDeclaration>['tone']>;

/**
 * The curated set of real DOM event names Button wires as static lit-html `@event` bindings.
 * Every member is a genuine `keyof HTMLElementEventMap`, so `pnpm check:templates` accepts each
 * binding. Extend by adding a member here and its one static binding line in `button()`.
 */
export type ButtonEventName =
  | 'click'
  | 'dblclick'
  | 'keydown'
  | 'keyup'
  | 'pointerdown'
  | 'pointerup'
  | 'focus'
  | 'blur';

/**
 * The handlers of `button()`: `on` plus the DOM event name, each receiving the correctly-typed
 * platform event (`onKeydown` → `KeyboardEvent`). `onClick` and `onDblclick` do not run while the
 * button is `disabled` or `loading`. See the file header for the guard rules.
 */
export type ButtonEventHandlers = {
  readonly [K in ButtonEventName as `on${Capitalize<K>}`]?:
    | ((event: HTMLElementEventMap[K]) => void)
    | undefined;
};

/** Extra `aria-*`/`data-*` attributes. `undefined` omits the attribute; booleans/numbers are
 * stringified. The attributes the button owns itself (`aria-busy`, `aria-disabled`) are ignored here;
 * use `loading`/`disabled` for those. */
export type ButtonAttributes = {
  readonly [K in `aria-${string}` | `data-${string}`]?: string | number | boolean | undefined;
};

/** Options for `button()`: those of `<sb-button>`, what only a native button takes, and the handlers. */
export interface ButtonOptions
  extends
    ButtonEventHandlers,
    Omit<FactoryOptions<typeof buttonDeclaration>, 'class' | 'label' | 'onClick'> {
  /** Extra `aria-*`/`data-*` attributes, e.g. `{ 'aria-expanded': open, 'aria-pressed': on }`. */
  readonly attrs?: ButtonAttributes;
  /** The native `autofocus`. */
  readonly autofocus?: boolean;
  /**
   * Escape-hatch extra classes: **the override contract** (§2/§9). Merged last through `cn`. Once
   * `@statebloom/ui/merge` is loaded, a conflicting consumer utility deterministically beats the
   * primitive's own default (`button({ class: 'px-8' })` → the `px-4` default is dropped, `px-8`
   * wins) instead of both surviving and leaving the winner to fragile CSS source order.
   */
  readonly class?: string | undefined;
  /** The `form` attribute: the id of the `<form>` this button belongs to, so a submit button
   * outside the form's subtree (e.g. a dialog footer) still submits it. */
  readonly form?: string | undefined;
  /** Passthrough to the native `id` attribute. */
  readonly id?: string;
  /** The text of a button without children. With children it is the accessible name, for a button
   * that shows only an icon. */
  readonly label?: string | undefined;
  readonly title?: string;
}

// No `min-width`: a button's inline size is `px-*` + its label, which clears 24px in every size recipe,
// and an explicit one would replace the flex `min-width: auto` content floor that keeps a squeezed
// button from cutting into its own label (see target-size.ts's header for that distinction).
//
// Pressed state: `active:translate-y-px` moves the whole button down one pixel while it is held,
// in every variant and tone. A position change is the one pressed signal that survives
// forced-colors mode (which replaces every background colour), and it needs no motion: the
// `transition-colors` below does not cover `translate`, so the shift is instant and there is
// nothing for `prefers-reduced-motion` to remove. `aria-disabled:active:translate-y-0` keeps a busy
// (`loading`) or `aria-disabled` button still when Space presses it from the keyboard. Each tone
// recipe below adds the colour half of the pressed state.
//
// Toggled on: `aria-pressed="true"` draws a 2px `currentColor` frame 2px inside the button, so a
// filled button keeps its fill around it. It is a real border on `::after`, so forced-colors mode
// keeps it, the button does not change size, and the focus ring outside the button is untouched.
const buttonBase =
  'sb:relative sb:inline-flex sb:items-center sb:justify-center sb:gap-2 sb:rounded-control sb:font-[family-name:inherit] sb:font-medium sb:transition-colors sb:duration-fast sb:ease-standard sb:active:translate-y-px sb:aria-disabled:active:translate-y-0 sb:aria-pressed:after:pointer-events-none sb:aria-pressed:after:absolute sb:aria-pressed:after:inset-0.5 sb:aria-pressed:after:rounded-[inherit] sb:aria-pressed:after:border-2 sb:aria-pressed:after:border-current sb:focus-visible:outline-hidden sb:focus-visible:ring-focus sb:focus-visible:ring-focus-ring sb:focus-visible:ring-offset-2 sb:focus-visible:ring-offset-surface sb:disabled:pointer-events-none sb:disabled:opacity-50 sb:disabled:border-transparent';

// The loading-state overlay's spinner: not `./spinner` (its `border-accent-strong` would be invisible
// on a `primary` button's accent-colored fill) and not a new inline SVG element (banned by the
// `design-token-inline-svg` guardrail outside icon.ts). `border-current` inherits the button's own
// text color, so it stays legible across every variant/tone pairing. No `motion-reduce:animate-none`,
// as with `./spinner`: a frozen loading ring reads as "hung", not "reduced motion". Forced colors
// paint the transparent top side like the others, so there it takes the background colour.
const loadingSpinnerClass =
  'sb:inline-block sb:h-4 sb:w-4 sb:animate-spin sb:rounded-full sb:border-2 sb:border-current sb:border-t-transparent sb:forced-colors:border-t-[Canvas]';

// The same state on a button the author wrote, whose children cannot be wrapped: its text is painted
// transparent (`color` stays, so `border-current` still has it), its child elements get the `opacity-0`,
// and the spinner is the `::after` box.
const authoredLoadingClass =
  'sb:[-webkit-text-fill-color:transparent] sb:[&>*]:opacity-0 sb:after:absolute sb:after:inset-0 sb:after:m-auto sb:after:h-4 sb:after:w-4 sb:after:animate-spin sb:after:rounded-full sb:after:border-2 sb:after:border-current sb:after:border-t-transparent sb:forced-colors:after:border-t-[Canvas]';

// A size is `control-size.ts`'s minimum height, padding and type scale. The height is the token
// `--sb-control-<size>` for a text label, for a lone icon and for every variant, with a border or
// without, and it is that of a field of the same `size`. The block padding is what a wrapped label keeps.
const buttonSizes: Record<ButtonSize, string> = {
  sm: `${CONTROL_MIN_BLOCK_CLASS.sm} sb:px-3 sb:py-0.5 sb:text-sm`,
  md: `${CONTROL_MIN_BLOCK_CLASS.md} sb:px-4 sb:py-1.5 sb:text-sm`,
  lg: `${CONTROL_MIN_BLOCK_CLASS.lg} sb:px-6 sb:py-1.5 sb:text-base`,
};

// `primary` is only its fill, which forced colors replace with the button face colour, so it gets a
// border there and nowhere else. The border is drawn by a `::before` laid over the button (`::after`
// is the pressed frame), so it takes no space and leaves the caller's padding and border classes in
// charge of the box. A disabled button's border takes the colour of its text.
const filledForcedColors =
  'sb:forced-colors:before:pointer-events-none sb:forced-colors:before:absolute sb:forced-colors:before:inset-0 sb:forced-colors:before:rounded-[inherit] sb:forced-colors:before:border sb:forced-colors:before:[border-color:ButtonText] sb:forced-colors:disabled:before:[border-color:GrayText]';

// tone × variant colour matrix. Every tone has a strong fill + paired contrast fg
// (`--color-{tone}-strong`/`--color-{tone}-strong-hover`/`--color-{tone}-contrast`), sourced from the
// tonal ramp's step-9/step-10 solids and bridged per theme by the alias layer, so `primary` is a real
// filled button for all six tones (`destructive` uses `--color-destructive`). `outline`/`ghost`/
// `subtle` stay on each tone's `-soft*` family for every tone: those are deliberately tinted,
// lower-emphasis variants. `neutral`'s non-primary variants use the plain surface/border/text-fg
// tokens rather than `neutral-soft*`: a plain-surface secondary/ghost/subtle button is the correct
// convention for "no tone", not a tinted one.
//
// `subtle` carries `border-border-control`. Without a border it is easy to confuse with `ghost` at a
// glance: the two would differ only by background tint, and `ghost`'s hover state shows the same
// tinted background `subtle` shows at rest. The border uses the neutral, uniform `--sb-border-control`
// token (the ≥3:1 interactive-boundary gray) rather than each tone's `-soft-border`: a tone-colored
// border is `outline`'s job (it is `outline`'s only structural signal against `ghost`), so giving
// `subtle` the same tone-colored edge would make `outline`/`subtle` collapse into each other. A
// neutral gray edge reads as "a lower-emphasis boundary" without competing with `outline`'s
// stronger, tone-colored one. `disabled` drops any border (`disabled:border-transparent` on
// `buttonBase`) rather than relying on the `disabled:opacity-50` fade alone: a border that only fades
// to 50% opacity keeps its shape legible, which reads as "a dimmed interactive control" rather than
// "a flat, non-interactive one".
// `primary` and `ghost` have no border of their own, so they say `border-0`: without a CSS reset
// (the island stylesheet ships none) a `<button>` keeps the browser's 2px outset border.
//
// Hover and pressed. Every recipe's `hover:` background differs from its rest background. `subtle`
// rests on a tint (`-soft`, or `surface-muted` for neutral) and hovers to the plain `surface`. A
// deeper tint (`-soft-border`) would move the background towards `-soft-text` and lower the text
// contrast, while `surface` sits on the far side of every `-soft` tint from its `-soft-text` in
// every theme (lighter in the light themes, darker in the dark ones), so a tone's hover never
// lowers its text contrast. The
// `active:` background repeats the hover one: on a touch screen there is no hover, so the press is
// the only moment the colour changes, and with the mouse the pressed state differs from the hover
// by the `active:translate-y-px` shift on `buttonBase`.
const buttonTones: Record<ButtonTone, Record<ButtonVariant, string>> = {
  accent: {
    primary:
      'sb:border-0 sb:bg-accent-strong sb:text-accent-contrast sb:hover:bg-accent-strong-hover sb:active:bg-accent-strong-hover',
    outline:
      'sb:border sb:border-accent-soft-border sb:bg-transparent sb:text-accent-soft-text sb:hover:bg-accent-soft sb:active:bg-accent-soft',
    ghost:
      'sb:border-0 sb:bg-transparent sb:text-accent-soft-text sb:hover:bg-accent-soft sb:active:bg-accent-soft',
    subtle:
      'sb:border sb:border-border-control sb:bg-accent-soft sb:text-accent-soft-text sb:hover:bg-surface sb:active:bg-surface',
  },
  neutral: {
    primary:
      'sb:border-0 sb:bg-neutral-strong sb:text-neutral-contrast sb:hover:bg-neutral-strong-hover sb:active:bg-neutral-strong-hover',
    outline:
      'sb:border sb:border-border-strong sb:bg-transparent sb:text-app-fg sb:hover:bg-surface-muted sb:active:bg-surface-muted',
    ghost:
      'sb:border-0 sb:bg-transparent sb:text-app-fg sb:hover:bg-surface-muted sb:active:bg-surface-muted',
    subtle:
      'sb:border sb:border-border-control sb:bg-surface-muted sb:text-app-fg sb:hover:bg-surface sb:active:bg-surface',
  },
  info: {
    primary:
      'sb:border-0 sb:bg-info-strong sb:text-info-contrast sb:hover:bg-info-strong-hover sb:active:bg-info-strong-hover',
    outline:
      'sb:border sb:border-info-soft-border sb:bg-transparent sb:text-info-soft-text sb:hover:bg-info-soft sb:active:bg-info-soft',
    ghost:
      'sb:border-0 sb:bg-transparent sb:text-info-soft-text sb:hover:bg-info-soft sb:active:bg-info-soft',
    subtle:
      'sb:border sb:border-border-control sb:bg-info-soft sb:text-info-soft-text sb:hover:bg-surface sb:active:bg-surface',
  },
  success: {
    primary:
      'sb:border-0 sb:bg-success-strong sb:text-success-contrast sb:hover:bg-success-strong-hover sb:active:bg-success-strong-hover',
    outline:
      'sb:border sb:border-success-soft-border sb:bg-transparent sb:text-success-soft-text sb:hover:bg-success-soft sb:active:bg-success-soft',
    ghost:
      'sb:border-0 sb:bg-transparent sb:text-success-soft-text sb:hover:bg-success-soft sb:active:bg-success-soft',
    subtle:
      'sb:border sb:border-border-control sb:bg-success-soft sb:text-success-soft-text sb:hover:bg-surface sb:active:bg-surface',
  },
  warning: {
    primary:
      'sb:border-0 sb:bg-warning-strong sb:text-warning-contrast sb:hover:bg-warning-strong-hover sb:active:bg-warning-strong-hover',
    outline:
      'sb:border sb:border-warning-soft-border sb:bg-transparent sb:text-warning-soft-text sb:hover:bg-warning-soft sb:active:bg-warning-soft',
    ghost:
      'sb:border-0 sb:bg-transparent sb:text-warning-soft-text sb:hover:bg-warning-soft sb:active:bg-warning-soft',
    subtle:
      'sb:border sb:border-border-control sb:bg-warning-soft sb:text-warning-soft-text sb:hover:bg-surface sb:active:bg-surface',
  },
  destructive: {
    primary:
      'sb:border-0 sb:bg-destructive sb:text-destructive-contrast sb:hover:bg-destructive-hover sb:active:bg-destructive-hover',
    outline:
      'sb:border sb:border-destructive-soft-border sb:bg-transparent sb:text-destructive-soft-text sb:hover:bg-destructive-soft sb:active:bg-destructive-soft',
    ghost:
      'sb:border-0 sb:bg-transparent sb:text-destructive-soft-text sb:hover:bg-destructive-soft sb:active:bg-destructive-soft',
    subtle:
      'sb:border sb:border-border-control sb:bg-destructive-soft sb:text-destructive-soft-text sb:hover:bg-surface sb:active:bg-surface',
  },
};

/** Compose the resolved class string for a button (exported for callers and tests). */
export function buttonClass(options: ButtonOptions = {}): string {
  const {
    variant = 'primary',
    size = 'md',
    tone = variant === 'primary' ? 'accent' : 'neutral',
    loading = false,
    class: extra,
  } = options;
  // `extra` is passed last so `cn` resolves any conflict in the consumer's favour once
  // `@statebloom/ui/merge` is loaded (the override contract, §2/§9).
  return cn(
    buttonBase,
    buttonSizes[size],
    buttonTones[tone][variant],
    variant === 'primary' && filledForcedColors,
    // Loading blocks interaction without the native `disabled` attribute (see file header), so the
    // pointer/cursor treatment `disabled:pointer-events-none` would otherwise give it is applied
    // explicitly here.
    loading && 'sb:pointer-events-none sb:cursor-wait',
    extra
  );
}

// Attributes the button manages itself; `attrs` never overrides them.
const OWNED_ATTRIBUTES: ReadonlySet<string> = new Set(['aria-busy', 'aria-disabled']);
const appliedAttributes = new WeakMap<Element, ReadonlySet<string>>();

// Applies `attrs` to the rendered <button> through a `ref` (lit has no attribute spread) and removes
// any attribute a previous render applied that is no longer present. The no-attrs case uses one stable
// callback so lit does not re-run a ref per render for the common button.
function attributesRef(attrs: ButtonAttributes | undefined): (element?: Element) => void {
  if (attrs === undefined) return clearAttributes;
  return (element) => {
    if (element === undefined) return;
    const next = new Set<string>();
    for (const [name, value] of Object.entries(attrs)) {
      if (value === undefined || OWNED_ATTRIBUTES.has(name)) continue;
      setCheckedAttribute(element, name, String(value));
      next.add(name);
    }
    for (const name of appliedAttributes.get(element) ?? []) {
      if (!next.has(name)) element.removeAttribute(name);
    }
    appliedAttributes.set(element, next);
  };
}
const clearAttributes = (element?: Element): void => {
  if (element === undefined) return;
  for (const name of appliedAttributes.get(element) ?? []) element.removeAttribute(name);
  appliedAttributes.delete(element);
};

/** A `loading` button stays focusable (no native `disabled`), so Enter/Space/implicit submission
 * still synthesize a click whose default action would submit/reset the form again. */
const blockLoadingActivation = (event: Event): void => {
  event.preventDefault();
};

/**
 * The generic Button primitive. Options-first, content-last (§3):
 *
 * ```ts
 * button({ variant: 'primary', size: 'sm', onClick: save }, 'Save plan');
 * button({ variant: 'ghost', tone: 'destructive', onClick: del }, icon, 'Delete');
 * ```
 */
export function button(options: ButtonOptions = {}, ...children: unknown[]): TemplateResult {
  const {
    type = 'button',
    autofocus = false,
    disabled = false,
    label,
    loading = false,
    testId,
    title,
    attrs,
    form,
    id,
    name,
    value,
  } = options;
  const content = children.length > 0 ? children : label;
  // The two spans of a loading button have no white space between them: it would become a flex item
  // there, and `gap-2` would widen the button.
  return html`<button
    class=${buttonClass(options)}
    type=${type}
    ?autofocus=${autofocus}
    ?disabled=${disabled}
    form=${ifDefined(form)}
    id=${ifDefined(id)}
    name=${ifDefined(name)}
    value=${ifDefined(value)}
    aria-label=${children.length > 0 ? (label ?? nothing) : nothing}
    aria-busy=${ifDefined(loading ? 'true' : undefined)}
    aria-disabled=${ifDefined(loading ? 'true' : undefined)}
    title=${ifDefined(title)}
    data-testid=${testId ?? nothing}
    @click=${loading ? blockLoadingActivation : (options.onClick ?? nothing)}
    @dblclick=${loading ? nothing : (options.onDblclick ?? nothing)}
    @keydown=${options.onKeydown ?? nothing}
    @keyup=${options.onKeyup ?? nothing}
    @pointerdown=${options.onPointerdown ?? nothing}
    @pointerup=${options.onPointerup ?? nothing}
    @focus=${options.onFocus ?? nothing}
    @blur=${options.onBlur ?? nothing}
    ${ref(attributesRef(attrs))}
  >
    ${
      loading
        ? html`<span class="sb:inline-flex sb:items-center sb:gap-2 sb:opacity-0">${content}</span
            ><span
              class="sb:absolute sb:inset-0 sb:inline-flex sb:items-center sb:justify-center"
              aria-hidden="true"
              ><span class=${loadingSpinnerClass}></span
            ></span>`
        : content
    }
  </button>`;
}

/** Keeps a click on a loading button from the listeners on the tag and above it. */
function blockWhileLoading(this: HTMLElement, event: Event): void {
  if (!(this as ButtonElement).loading) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}

/**
 * `<sb-button>`: {@link button} as an element, in one of two forms.
 *
 * ```html
 * <sb-button tone="info"><button type="submit">Save</button></sb-button>
 * <sb-button tone="info" label="Save"></sb-button>
 * ```
 *
 * In the first the author writes the native `<button>` or `<a href>`, with an icon if it needs one,
 * and the element styles it. In the second the element renders a `<button>` with `label` as its text.
 * Either way the role, the keyboard and the form are the browser's, and the native `click` bubbles
 * from the button; it does not fire while the button is disabled or loading. `focus()`, `blur()` and
 * `click()` act on the native button.
 */
export class ButtonElement extends /* @__PURE__ */ declaredElement(buttonDeclaration) {
  public constructor() {
    super();
    this.addEventListener('click', blockWhileLoading, true);
    this.addEventListener('dblclick', blockWhileLoading, true);
  }

  protected override decorate(control: HTMLElement): ControlAdditions {
    const { loading } = this;
    const busy = loading ? 'true' : undefined;
    return {
      attributes: { 'aria-busy': busy, 'aria-disabled': busy },
      class: cn(
        buttonClass({
          class: this.rootClass,
          loading,
          size: this.size,
          tone: this.tone,
          variant: this.variant,
        }),
        control.localName === 'a' && 'sb:no-underline',
        loading && authoredLoadingClass
      ),
    };
  }

  protected override template(): TemplateResult {
    return button({
      autofocus: this.autofocus,
      class: this.rootClass,
      disabled: this.disabled,
      form: this.getAttribute('form') ?? undefined,
      label: this.label,
      loading: this.loading,
      name: this.name,
      size: this.size,
      testId: this.testId,
      tone: this.tone,
      type: this.type,
      value: this.value,
      variant: this.variant,
    });
  }
}

/** StateBloom's default tag for the button (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link defineButton} to register under another. */
export const BUTTON_DEFAULT_TAG = 'sb-button';

/**
 * Register {@link ButtonElement} under `tag` (default {@link BUTTON_DEFAULT_TAG}). Registration is
 * caller-invoked, so importing this module has no side effect, and idempotent via `defineElement`.
 */
export function defineButton(tag: `${string}-${string}` = resolveTag('button')): void {
  defineElement(tag, ButtonElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-button': ButtonElement;
  }
}

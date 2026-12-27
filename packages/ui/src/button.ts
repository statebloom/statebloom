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
} from '@statebloom/view/view';
import { cn } from './cn.js';
import { TARGET_SIZE_MIN_BLOCK_CLASS } from './target-size.js';

/** What `<sb-button>` takes: its attributes, its properties and the shared options of `button()`. */
export const buttonDeclaration = /* @__PURE__ */ declareElement({
  display: 'contents',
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
 * Every member is a genuine `keyof HTMLElementEventMap`, and `lit-analyzer`'s `no-unknown-event` gate
 * accepts each binding. Extend by adding a member here and its one static binding line in `button()`.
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

// `min-h-[24px]`: WCAG 2.2 SC 2.5.8's 24px floor, on the base rather than on any one size recipe,
// because the shortfall is a property of the content, not of the size (see `buttonSizes` below).
// Block axis only: a button's inline size is `px-*` + its label, which clears 24px in every
// size recipe, and an explicit `min-width` would replace the flex
// `min-width: auto` content floor that keeps a squeezed button from cutting into its own label (see
// target-size.ts's header for that distinction).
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
const buttonBase = `relative inline-flex ${TARGET_SIZE_MIN_BLOCK_CLASS} items-center justify-center gap-2 rounded-control font-[family-name:inherit] font-medium transition-colors duration-fast ease-standard active:translate-y-px aria-disabled:active:translate-y-0 aria-pressed:after:pointer-events-none aria-pressed:after:absolute aria-pressed:after:inset-0.5 aria-pressed:after:rounded-[inherit] aria-pressed:after:border-2 aria-pressed:after:border-current focus-visible:outline-hidden focus-visible:ring-focus focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:pointer-events-none disabled:opacity-50 disabled:border-transparent`;

// The loading-state overlay's spinner: not `./spinner` (its `border-accent-strong` would be invisible
// on a `primary` button's accent-colored fill) and not a new inline SVG element (banned by the
// `design-token-inline-svg` guardrail outside icon.ts). `border-current` inherits the button's own
// text color, so it stays legible across every variant/tone pairing. No `motion-reduce:animate-none`,
// as with `./spinner`: a frozen loading ring reads as "hung", not "reduced motion". Forced colors
// paint the transparent top side like the others, so there it takes the background colour.
const loadingSpinnerClass =
  'inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent forced-colors:border-t-[Canvas]';

// The same state on a button the author wrote, whose children cannot be wrapped: its text is painted
// transparent (`color` stays, so `border-current` still has it), its child elements get the `opacity-0`,
// and the spinner is the `::after` box.
const authoredLoadingClass =
  '[-webkit-text-fill-color:transparent] [&>*]:opacity-0 after:absolute after:inset-0 after:m-auto after:h-4 after:w-4 after:animate-spin after:rounded-full after:border-2 after:border-current after:border-t-transparent forced-colors:after:border-t-[Canvas]';

// A size recipe here is padding + type scale, never a height, so the rendered height is `py-*` (plus
// the border, on `outline`/`subtle`) + whatever line box the content establishes:
//
//   sm + a text label  →  py-1.5 (2×6px) + `text-sm`'s 20px line box  = 32px
//   sm + a lone icon   →  py-1.5 (2×6px) + `size-4`'s 16px box        = 28px
//
// That is expected, not a defect in `sm`: a flex container with no inline text child establishes no
// line box, so `text-sm`'s `line-height` has nothing to act on and the icon's own box is the whole
// content height. "The sm recipe is 32px tall" holds for text only. The floor that makes the
// icon-only case safe when a consumer rescales `--spacing` lives on `buttonBase` above rather than here: a
// `min-height` on the recipe would have to be repeated per size and would still miss any future one.
const buttonSizes: Record<ButtonSize, string> = {
  sm: 'px-3 py-1.5 text-sm',
  md: 'px-4 py-2 text-sm',
  lg: 'px-6 py-2.5 text-base',
};

// `outline` and `subtle` draw a 1px border, so their block padding gives that pixel back and every
// variant of one size has one height. A transparent border on `primary`/`ghost` instead would turn
// visible under forced colors, which `ghost`, text in every mode, must not.
const borderedButtonSizes: Record<ButtonSize, string> = {
  sm: 'px-3 py-[calc(var(--spacing)*1.5-1px)] text-sm',
  md: 'px-4 py-[calc(var(--spacing)*2-1px)] text-sm',
  lg: 'px-6 py-[calc(var(--spacing)*2.5-1px)] text-base',
};

// `primary` is only its fill, which forced colors replace with the button face colour, so it gets a
// border there and nowhere else. The border is drawn by a `::before` laid over the button (`::after`
// is the pressed frame), so it takes no space and leaves the caller's padding and border classes in
// charge of the box. A disabled button's border takes the colour of its text.
const filledForcedColors =
  'forced-colors:before:pointer-events-none forced-colors:before:absolute forced-colors:before:inset-0 forced-colors:before:rounded-[inherit] forced-colors:before:border forced-colors:before:[border-color:ButtonText] forced-colors:disabled:before:[border-color:GrayText]';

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
// tinted background `subtle` shows at rest. The border uses the neutral, uniform `--border-control`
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
      'border-0 bg-accent-strong text-accent-contrast hover:bg-accent-strong-hover active:bg-accent-strong-hover',
    outline:
      'border border-accent-soft-border bg-transparent text-accent-soft-text hover:bg-accent-soft active:bg-accent-soft',
    ghost:
      'border-0 bg-transparent text-accent-soft-text hover:bg-accent-soft active:bg-accent-soft',
    subtle:
      'border border-border-control bg-accent-soft text-accent-soft-text hover:bg-surface active:bg-surface',
  },
  neutral: {
    primary:
      'border-0 bg-neutral-strong text-neutral-contrast hover:bg-neutral-strong-hover active:bg-neutral-strong-hover',
    outline:
      'border border-border-strong bg-transparent text-app-fg hover:bg-surface-muted active:bg-surface-muted',
    ghost: 'border-0 bg-transparent text-app-fg hover:bg-surface-muted active:bg-surface-muted',
    subtle:
      'border border-border-control bg-surface-muted text-app-fg hover:bg-surface active:bg-surface',
  },
  info: {
    primary:
      'border-0 bg-info-strong text-info-contrast hover:bg-info-strong-hover active:bg-info-strong-hover',
    outline:
      'border border-info-soft-border bg-transparent text-info-soft-text hover:bg-info-soft active:bg-info-soft',
    ghost: 'border-0 bg-transparent text-info-soft-text hover:bg-info-soft active:bg-info-soft',
    subtle:
      'border border-border-control bg-info-soft text-info-soft-text hover:bg-surface active:bg-surface',
  },
  success: {
    primary:
      'border-0 bg-success-strong text-success-contrast hover:bg-success-strong-hover active:bg-success-strong-hover',
    outline:
      'border border-success-soft-border bg-transparent text-success-soft-text hover:bg-success-soft active:bg-success-soft',
    ghost:
      'border-0 bg-transparent text-success-soft-text hover:bg-success-soft active:bg-success-soft',
    subtle:
      'border border-border-control bg-success-soft text-success-soft-text hover:bg-surface active:bg-surface',
  },
  warning: {
    primary:
      'border-0 bg-warning-strong text-warning-contrast hover:bg-warning-strong-hover active:bg-warning-strong-hover',
    outline:
      'border border-warning-soft-border bg-transparent text-warning-soft-text hover:bg-warning-soft active:bg-warning-soft',
    ghost:
      'border-0 bg-transparent text-warning-soft-text hover:bg-warning-soft active:bg-warning-soft',
    subtle:
      'border border-border-control bg-warning-soft text-warning-soft-text hover:bg-surface active:bg-surface',
  },
  destructive: {
    primary:
      'border-0 bg-destructive text-destructive-contrast hover:bg-destructive-hover active:bg-destructive-hover',
    outline:
      'border border-destructive-soft-border bg-transparent text-destructive-soft-text hover:bg-destructive-soft active:bg-destructive-soft',
    ghost:
      'border-0 bg-transparent text-destructive-soft-text hover:bg-destructive-soft active:bg-destructive-soft',
    subtle:
      'border border-border-control bg-destructive-soft text-destructive-soft-text hover:bg-surface active:bg-surface',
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
    (variant === 'outline' || variant === 'subtle' ? borderedButtonSizes : buttonSizes)[size],
    buttonTones[tone][variant],
    variant === 'primary' && filledForcedColors,
    // Loading blocks interaction without the native `disabled` attribute (see file header), so the
    // pointer/cursor treatment `disabled:pointer-events-none` would otherwise give it is applied
    // explicitly here.
    loading && 'pointer-events-none cursor-wait',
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
  } = options;
  // The types are written out because lit-analyzer cannot read the ones derived from the declaration.
  const {
    name,
    value,
  }: { readonly name?: string | undefined; readonly value?: string | undefined } = options;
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
        ? html`<span class="inline-flex items-center gap-2 opacity-0">${content}</span
            ><span
              class="absolute inset-0 inline-flex items-center justify-center"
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
        control.localName === 'a' && 'no-underline',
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

// The `@statebloom/view/shadow` entry point: `shadowRoot()`, which makes a `defineView` element render
// into a shadow root (ADR-0017, profile 4). It is for a component of an application whose children a
// host changes, or that needs its styles and markup apart from the page. No element of the packages uses
// it (ADR-0041 §4 says why).
//
// `defineView` takes the result as its `shadow` option and calls `extend()` on the class it generated,
// as it does with `formValue()`. The generated class renders into the shadow root its element has, so
// what a view without the option pays for is one property read per commit.
//
// Reasoning: packages/view/DESIGN.md, `shadow.ts`.
import type { Renderable } from './define-view-types.js';

/** A stylesheet of a shadow root: its text, or a sheet that was made already. */
export type ShadowStyles = CSSStyleSheet | string;

/** What {@link shadowRoot} takes. */
export interface ShadowRootOptions {
  /**
   * Let the platform move the focus into the shadow root: `focus()` on the element, and a click on a part
   * of it that takes no focus, focus the first control inside. Default `false`. A view with
   * `formAssociated` does not need it for `focus()` and its label.
   */
  readonly delegatesFocus?: boolean;
  /**
   * The styles of the shadow root, in cascade order. They are adopted as constructed stylesheets, which a
   * `style-src 'self'` policy allows. `@import` does nothing in one. Prefer text: it is parsed at the first
   * element, so the module also loads where there is no DOM.
   */
  readonly styles?: ShadowStyles | readonly ShadowStyles[];
}

/** What {@link shadowRoot} returns, for the `shadow` option of `defineView`. */
export interface ViewShadow {
  readonly delegatesFocus: boolean;
  /** Called by `defineView` with the class it generated; returns the one to register. */
  extend(View: CustomElementConstructor, definition: object): CustomElementConstructor;
  /** The stylesheets every element of the view adopts. */
  sheets(): CSSStyleSheet[];
}

/** The members of the generated class this module reads or extends (`define-view-element.ts`). */
interface ViewBase extends HTMLElement {
  capturedContent: readonly Node[] | undefined;
  deriveState(): unknown;
  readonly inputAccessors: { content?: Renderable };
}

/** The part of a definition this module reads. A hot update replaces the options. */
interface ShadowViewDefinition {
  readonly activeOptions: { readonly shadow: ViewShadow };
}

/** Views that are given the same text share one sheet, such as the utility classes of a page. */
const parsed = new Map<string, CSSStyleSheet>();

function sheetOf(styles: ShadowStyles): CSSStyleSheet {
  if (typeof styles !== 'string') return styles;
  let sheet = parsed.get(styles);
  if (sheet === undefined) {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(styles);
    parsed.set(styles, sheet);
  }
  return sheet;
}

/**
 * Render a `defineView` element into an open shadow root. The children written between its tags stay where
 * they are, and a `<slot>` in the template shows them, so a host can add, move and remove them at any
 * time. `${content}` stands for the slot without a name.
 *
 * ```ts
 * defineView({
 *   tag: 'my-panel',
 *   shadow: shadowRoot({ styles: ':host { display: block } ::slotted(h2) { margin: 0 }' }),
 *   state: () => ({}),
 *   template: () => html`<header><slot name="title"></slot></header><slot></slot>`,
 * });
 * ```
 */
export function shadowRoot(options: ShadowRootOptions = {}): ViewShadow {
  const { delegatesFocus = false, styles = [] } = options;
  let sheets: CSSStyleSheet[] | undefined;
  return {
    delegatesFocus,
    extend: (View, definition) =>
      shadowView(View as unknown as new () => ViewBase, definition as ShadowViewDefinition),
    sheets: () => (sheets ??= [styles].flat().map(sheetOf)),
  };
}

function shadowView(
  View: new () => ViewBase,
  definition: ShadowViewDefinition
): CustomElementConstructor {
  return class ShadowView extends View {
    constructor() {
      super();
      // On an element with a declarative shadow root this empties that root and returns it.
      this.attachShadow({
        delegatesFocus: definition.activeOptions.shadow.delegatesFocus,
        mode: 'open',
      });
      // Set, so that the first connect takes no children and does not wait for the parser.
      this.capturedContent = [];
      this.inputAccessors.content = this.ownerDocument.createElement('slot');
    }

    // A new `state()`: the first, or the one of a hot update, which can bring other styles.
    override deriveState(): unknown {
      const root = this.shadowRoot!;
      // A simulated DOM may not have it.
      if ('adoptedStyleSheets' in root) {
        root.adoptedStyleSheets = definition.activeOptions.shadow.sheets();
      }
      return super.deriveState();
    }
  };
}

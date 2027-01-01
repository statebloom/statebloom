// The frame of an application: `<sb-app-shell>` and `appShell(options, ...children)`. It lays out the
// author's `<header>`, `<nav>` and `<main>`. When it is too narrow for a column, the same `<nav>` becomes
// a popover that a button opens. Design reasoning: packages/ui/DESIGN.md, "app-shell.ts".
//
// Rules:
//   - The author's children are never moved, wrapped or replaced. The shell styles them from its own
//     classes and adds one node, with the button, before the `<header>`: Tab goes in document order.
//   - One source for the breakpoint: the width of `[data-app-shell-measure]`, which CSS computes from the
//     shell's width in `rem`. Larger text gives the narrow form as a narrower screen does.
//     `pre-upgrade.ts` wraps the column at the same width. The box has a height, so its size also
//     changes when a hidden shell is shown.
//   - Focus inside the `<nav>` goes to the button when the `<nav>` is hidden, and stays when the column
//     comes back.
//   - The panel is not modal. It opens below the button and closes on Escape, on a press outside, on a
//     followed link and when focus goes elsewhere, so it never covers what has the focus.
//   - Nothing is animated.
import {
  declaredElement,
  declareElement,
  elementFactory,
  type Additions,
  type FactoryOptions,
} from '@statebloom/view/element';
import { messageSource, type MessageSource } from '@statebloom/view/messages';
import { focusTransiently } from '@statebloom/view/overlays';
import {
  cx,
  defineElement,
  html,
  nothing,
  render,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view';
import { stylesheetCheck } from './stylesheet-check-gate.js';
import type { AppShellMessages } from './messages.js';

const appShellText: MessageSource<AppShellMessages> = /* @__PURE__ */ messageSource({
  appShell: { menu: 'Menu' },
});

/** What `<sb-app-shell>` takes: the shared options of every element. The rest is its children. */
export const appShellDeclaration = /* @__PURE__ */ declareElement({
  children: 'content',
  display: 'sb:grid',
  messages: appShellText,
  names: '[data-app-shell-toggle]',
});

/** Options for `appShell()`. */
export type AppShellOptions = FactoryOptions<typeof appShellDeclaration>;

// The header is as high as the button with its margins, in both forms.
const shellBase = [
  'sb:[&>*]:box-border sb:[&>*]:col-span-full',
  'sb:[&>header]:min-h-[calc(max(var(--sb-control-md,2.5rem),var(--sb-target-min,24px))+var(--spacing)*4)]',
  'sb:[&>header:not([hidden])]:flex sb:[&>header]:flex-wrap sb:[&>header]:items-center sb:[&>header]:gap-3',
  'sb:[&>header]:border-b sb:[&>header]:border-border sb:[&>header]:px-4 sb:[&>header]:py-2',
  'sb:[&>nav]:p-3 sb:[&>nav]:overflow-y-auto',
].join(' ');

// The element after the `<nav>` is the second column, so a page can have a banner above and a footer below.
const columnClass =
  'sb:grid-cols-[15rem_minmax(0,1fr)] sb:[&>nav]:[grid-column:1] sb:[&>nav+*]:[grid-column:2] sb:[&>nav]:sticky sb:[&>nav]:top-0 sb:[&>nav]:max-h-dvh sb:[&>nav]:self-start';

const narrowClass =
  'sb:grid-cols-[minmax(0,1fr)] sb:[&>header]:ps-[calc(max(var(--sb-control-md,2.5rem),var(--sb-target-min,24px))+var(--spacing)*6)]';

// `:popover-open` and not the `[popover]` rule of the browser alone: an author's `flex` on the `<nav>` would
// show a closed panel. The width leaves some of the page to press.
const panelClass =
  'sb:[&>nav:not(:popover-open)]:hidden sb:[&>nav]:fixed sb:[&>nav]:start-0 sb:[&>nav]:end-auto sb:[&>nav]:top-[calc(var(--sb-app-shell-top,0px)+var(--spacing)*2)] sb:[&>nav]:bottom-0 sb:[&>nav]:m-0 sb:[&>nav]:h-auto sb:[&>nav]:w-80 sb:[&>nav]:max-w-[calc(100vw-3rem)] sb:[&>nav]:border sb:[&>nav]:border-border sb:[&>nav]:bg-surface sb:[&>nav]:text-app-fg sb:[&>nav]:shadow-overlay';

const toggleClass =
  'sb:z-raised sb:m-0 sb:inline-flex sb:size-[max(var(--sb-control-md,2.5rem),var(--sb-target-min,24px))] sb:cursor-pointer sb:items-center sb:justify-center sb:rounded-control sb:border-0 sb:bg-transparent sb:p-0 sb:text-app-fg sb:transition-colors sb:duration-fast sb:ease-standard sb:hover:bg-surface-muted sb:active:translate-y-px sb:active:bg-surface-muted sb:focus-visible:outline-hidden sb:focus-visible:ring-focus sb:focus-visible:ring-focus-ring sb:print:hidden';

// Three bars, drawn with borders, which forced colors keep.
const barsClass =
  "sb:relative sb:block sb:h-3.5 sb:w-4.5 sb:border-y-2 sb:border-current sb:before:absolute sb:before:inset-x-0 sb:before:top-1 sb:before:border-t-2 sb:before:border-current sb:before:content-['']";

/** The width of `[data-app-shell-measure]`, in px, when the shell is as wide as the breakpoint. */
const AT_BREAKPOINT = 1;

/**
 * How much wider than the breakpoint, in px, the shell has to get for the column to come back. Hiding the
 * column can shorten the page and take its scrollbar away. The width that gives back must not bring the
 * column back, or the two forms would alternate forever.
 */
const RETURN_MARGIN = 20;

/**
 * Whether the browser has the Popover API: Baseline `newly` since 2025-01-27, ledger row in
 * `scripts/statebloom-guards/baseline-fallback-expiries.tsv` (ADR-0011). Without it the panel is a part of
 * the page that opens under the header.
 */
const hasPopover = (): boolean => 'popover' in HTMLElement.prototype;

let shells = 0;

/**
 * `<sb-app-shell>`: a header, a navigation and a main region. Write them as its children:
 *
 * ```html
 * <sb-app-shell>
 *   <header>Acme</header>
 *   <nav aria-label="Main">…</nav>
 *   <main id="main" tabindex="-1">…</main>
 * </sb-app-shell>
 * ```
 */
export class AppShellElement extends /* @__PURE__ */ declaredElement(appShellDeclaration) {
  /** The one node of the shell's own: what measures the width, and the button. */
  #bar: HTMLElement | undefined;
  #nav: HTMLElement | null = null;
  #narrow = false;
  #open = false;
  /** Escape was pressed in the panel, which stays until the focus is on the button. */
  #closing = false;
  /** Ends the listeners of an open panel. */
  #whileOpen: AbortController | undefined;
  #sizes: ResizeObserver | undefined;
  #parts: MutationObserver | undefined;

  protected override decorateTag(): Additions {
    stylesheetCheck?.();
    const popover = hasPopover();
    return {
      attributes: { 'data-testid': this.testId },
      class: cx(
        shellBase,
        this.#narrow ? narrowClass : columnClass,
        this.#narrow && popover && panelClass,
        this.#narrow && !popover && !this.#open && 'sb:[&>nav]:hidden'
      ),
    };
  }

  protected override updated(): void {
    const nav = this.querySelector<HTMLElement>(':scope > nav');
    if (nav !== this.#nav) this.#adopt(nav);
    const first = this.querySelector(':scope > header') ?? nav;
    const bar = (this.#bar ??= this.ownerDocument.createElement('div'));
    if (first === null) bar.remove();
    else if (first.previousElementSibling !== bar) first.before(bar);
    this.#renderBar(first !== nav);
    if (this.#sizes === undefined) this.#watch(bar);
    this.#measure();
  }

  public override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#sizes?.disconnect();
    this.#sizes = undefined;
    this.#parts?.disconnect();
    this.#adopt(null);
    this.#narrow = false;
  }

  #watch(bar: HTMLElement): void {
    if (typeof ResizeObserver === 'undefined') return;
    this.#sizes = new ResizeObserver(() => {
      this.#measure();
      this.#place();
    });
    this.#sizes.observe(bar.firstElementChild!);
    this.#parts = new MutationObserver(() => this.requestUpdate());
    this.#parts.observe(this, { childList: true });
  }

  #renderBar(besideHeader: boolean): void {
    const bar = this.#bar!;
    bar.className = besideHeader ? 'sb:relative sb:h-0' : 'sb:relative';
    const toggle = (): TemplateResult => {
      const id = this.#nav!.id;
      const popover = hasPopover();
      const place = besideHeader
        ? 'sb:absolute sb:start-3 sb:top-2'
        : 'sb:relative sb:ms-3 sb:mt-2';
      return html`<button
        type="button"
        class=${cx(toggleClass, place)}
        aria-controls=${id}
        aria-expanded=${this.#open ? 'true' : 'false'}
        aria-label=${this.text.menu}
        data-app-shell-toggle
        data-state=${this.#open ? 'open' : 'closed'}
        popovertarget=${popover && !this.#closing ? id : nothing}
        @click=${popover ? nothing : this.#toggleInPage}
      >
        <span class=${barsClass}></span>
      </button>`;
    };
    render(
      html`<div
          class="sb:invisible sb:absolute sb:h-1 sb:w-[calc(100%-48rem+1px)]"
          data-app-shell-measure
        ></div>
        ${this.#narrow && this.#nav !== null ? toggle() : nothing}`,
      bar
    );
  }

  /** Take `nav` as the navigation, or none, and give the previous one back as it was. */
  #adopt(nav: HTMLElement | null): void {
    const previous = this.#nav;
    this.#whileOpen?.abort();
    this.#open = false;
    this.#closing = false;
    if (previous !== null) {
      previous.removeEventListener('beforetoggle', this.#beforeToggle);
      previous.removeEventListener('toggle', this.#toggled);
      previous.removeEventListener('click', this.#clicked);
      if (this.#narrow) previous.removeAttribute('popover');
    }
    this.#nav = nav;
    if (nav === null) return;
    if (nav.id === '') nav.id = `sb-app-shell-nav-${(shells += 1)}`;
    nav.addEventListener('beforetoggle', this.#beforeToggle);
    nav.addEventListener('toggle', this.#toggled);
    nav.addEventListener('click', this.#clicked);
    if (this.#narrow && hasPopover()) nav.setAttribute('popover', 'auto');
  }

  #measure(): void {
    if (this.#nav === null) {
      if (this.#narrow) this.#show(false);
      return;
    }
    // Not laid out: hidden, or in a simulated DOM. The form stays.
    if (this.offsetWidth === 0) return;
    const { width } = this.#bar!.firstElementChild!.getBoundingClientRect();
    const narrow = width < AT_BREAKPOINT + (this.#narrow ? RETURN_MARGIN : 0);
    if (narrow !== this.#narrow) this.#show(narrow);
  }

  /** Change the form. The `<nav>` stays the node it is, and focus is not lost. */
  #show(narrow: boolean): void {
    const nav = this.#nav;
    const active = this.#active;
    const inNav = nav?.contains(active) === true;
    const onToggle = this.#bar!.contains(active);
    this.#narrow = narrow;
    if (narrow) {
      this.#renderBar(this.#bar!.nextElementSibling !== nav);
      if (inNav) this.#toggle!.focus();
      if (hasPopover()) nav!.setAttribute('popover', 'auto');
    } else {
      // An open panel closes with the attribute, and the browser then moves focus out of it.
      nav?.removeAttribute('popover');
      this.#whileOpen?.abort();
      this.#open = false;
      this.#closing = false;
    }
    this.requestUpdate();
    this.flushUpdate();
    if (narrow) return;
    if (inNav && this.#active !== active) (active as HTMLElement).focus({ preventScroll: true });
    else if (onToggle && nav !== null) focusTransiently(nav);
  }

  get #active(): Element | null {
    return (this.getRootNode() as Document | ShadowRoot).activeElement;
  }

  get #toggle(): HTMLElement | null {
    return this.#bar!.querySelector<HTMLElement>('[data-app-shell-toggle]');
  }

  /** Put the panel under the button, wherever the page is scrolled to. */
  #place(): void {
    const toggle = this.#toggle;
    if (toggle === null) return;
    const top = Math.max(0, toggle.getBoundingClientRect().bottom);
    this.style.setProperty('--sb-app-shell-top', `${top}px`);
  }

  #setOpen(open: boolean): void {
    if (open === this.#open) return;
    this.#open = open;
    this.requestUpdate();
  }

  // `toggle` comes in a later task. What closes the panel must work from the moment it is open.
  readonly #beforeToggle = (event: ToggleEvent): void => {
    if (event.newState === 'open') {
      this.#place();
      this.#listen();
    } else {
      this.#leave();
    }
  };

  readonly #toggled = (event: ToggleEvent): void => {
    const open = event.newState === 'open';
    if (!open && this.#closing) {
      this.#closing = false;
      this.requestUpdate();
    }
    this.#setOpen(this.#narrow && open && !this.#closing);
  };

  readonly #toggleInPage = (): void => {
    if (this.#open) {
      this.#close();
      return;
    }
    this.#setOpen(true);
    this.#listen();
  };

  #listen(): void {
    this.#whileOpen?.abort();
    this.#whileOpen = new AbortController();
    const { signal } = this.#whileOpen;
    const root = this.ownerDocument;
    root.addEventListener('focusin', this.#focusMoved, { signal });
    root.addEventListener('scroll', () => this.#place(), { capture: true, passive: true, signal });
    // On the window, after the overlays inside the panel, which listen on the document.
    root.defaultView!.addEventListener('keydown', this.#escaped, { signal });
  }

  /** Before the panel is hidden: focus inside it goes to the button. */
  #leave(): void {
    this.#whileOpen?.abort();
    if (!this.#narrow || this.#nav?.contains(this.#active) !== true) return;
    // The button says collapsed before it takes the focus, or a screen reader can say "expanded".
    this.#setOpen(false);
    this.flushUpdate();
    this.#toggle?.focus();
  }

  #close(): void {
    if (!this.#narrow) return;
    if (hasPopover()) {
      this.#nav?.hidePopover();
    } else {
      this.#leave();
      this.#setOpen(false);
    }
  }

  readonly #focusMoved = (event: FocusEvent): void => {
    const path = event.composedPath();
    if (path.includes(this.#nav!) || path.includes(this.#bar!)) return;
    // A press on text in the panel gives focus to the nearest focusable ancestor. Tab never does.
    if ((path[0] as Node).contains(this.#nav)) return;
    this.#close();
  };

  /**
   * Escape in the panel. A browser tells a screen reader of a new state with the next frame, and of the
   * focus at once, so with both together the reader says "expanded" for the button. And it takes the state
   * of a button with `popovertarget` from the panel, whatever `aria-expanded` is. So the button first gives
   * up the attribute and says collapsed, then it takes the focus, and then the panel goes.
   */
  readonly #escaped = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    const nav = this.#nav!;
    if (!hasPopover()) {
      event.preventDefault();
      this.#close();
      return;
    }
    // The browser closes the panel itself, and a popover inside it first.
    if (!nav.contains(this.#active) || nav.querySelector(':popover-open') !== null) return;
    event.preventDefault();
    if (this.#closing) return;
    this.#closing = true;
    this.#setOpen(false);
    this.flushUpdate();
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!this.#closing) return;
        this.#toggle?.focus();
        nav.hidePopover();
      })
    );
  };

  /** A followed link closes the panel, also one that a router handles. One that opens elsewhere does not. */
  readonly #clicked = (event: MouseEvent): void => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[href]');
    if (link === null || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (link.hasAttribute('download') || !['', '_self'].includes(link.target)) return;
    this.#close();
  };
}

/**
 * `<sb-app-shell>` for a lit template. The children are the author's own landmarks:
 *
 * ```ts
 * appShell(
 *   {},
 *   html`<header>Acme</header>
 *     <nav aria-label="Main">${sideNav({}, links)}</nav>
 *     <main id="main" tabindex="-1">${view}</main>`
 * );
 * ```
 */
export const appShell: (
  options: AppShellOptions,
  ...children: readonly unknown[]
) => TemplateResult = /* @__PURE__ */ elementFactory(AppShellElement, 'app-shell');

/** StateBloom's default tag for the application shell (the `sb-*` prefix, ADR-0006 §2). Pass an explicit
 * tag to {@link defineAppShell} to register under another. */
export const APP_SHELL_DEFAULT_TAG = 'sb-app-shell';

/**
 * Register {@link AppShellElement} under `tag` (default {@link APP_SHELL_DEFAULT_TAG}). Registration is
 * caller-invoked, so importing this module has no side effect, and idempotent via `defineElement`.
 */
export function defineAppShell(tag: `${string}-${string}` = resolveTag('app-shell')): void {
  defineElement(tag, AppShellElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-app-shell': AppShellElement;
  }
}

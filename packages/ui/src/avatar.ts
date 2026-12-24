// Avatar primitive: an image with fallback to initials or a User icon. Renders an `<img>` when `src`
// is provided and the image loads; if the image is missing, fails to load, or `src` is unset, shows
// a fallback: either `initials` text (if provided) or a User icon.
//
// Implemented as a **plain custom element** (`extends HTMLElement`, not FormAssociatedElement)
// because avatar has stateful internal behavior: it tracks which image `src` failed to load in a
// private field that drives the fallback/image rendering decision. A stateless template function
// would need to expose load state to the caller, polluting the configuration API. The stateful
// pattern also matches slider.ts and combobox.ts, so call sites follow a consistent
// ".configuration = { ... }" idiom.
//
// **ARIA and decorative-vs-meaningful handling:** Avatar distinguishes between decorative and
// meaningful alt text per WAI-ARIA conventions:
//
//   - **Meaningful** (`alt` non-empty): in the image case the img element carries the alt text (the
//     img's own alt is the accessible name; the host needs no additional role). In the fallback case
//     the container gets `role="img"` + `aria-label=${alt}` so the element is named; the
//     initials/icon inside are marked `aria-hidden="true"` so they are not spelled out separately.
//
//   - **Decorative** (`alt` absent/empty): in the image case the img element has an empty alt=""
//     (the empty alt attribute is required; omitting it is incorrect). In the fallback case the
//     container gets `aria-hidden="true"` so neither initials nor icon are announced.
//
// **Icon fallback:** Uses `icon('User', { size })` from `@statebloom/view`'s generic icon mechanism
// rather than inline SVG, which keeps SVG centralized. The consuming host registers the actual
// `'User'` glyph in its own catalog via `registerIcons` at boot; this package names the glyph by
// string contract and stays free of any concrete icon catalog.
//
// Size axis (`sm | md | lg`) maps to height/width Tailwind utilities plus matching text sizes,
// following the button.ts pattern.
import {
  defineElement,
  html,
  icon,
  type IconSize,
  nothing,
  render,
  setDefaultDisplay,
  tag as resolveTag,
  type TemplateResult,
  upgradeProperties,
} from '@statebloom/view/view';
import { cn } from './cn.js';
import { HTMLElementBase } from './html-element-base.js';

/** Size axis of `avatar()`. */
export type AvatarSize = 'sm' | 'md' | 'lg';

/** Configuration for `<sb-avatar>`. */
export interface AvatarConfiguration {
  /** Accessible name. Present and non-empty: meaningful (`role="img"` in the fallback case);
   * absent/empty: decorative (the fallback gets `aria-hidden`). Per WAI-ARIA conventions. */
  readonly alt?: string;
  /** Escape-hatch extra classes, merged last via `cn`; wins Tailwind conflicts once `@statebloom/ui/merge` is loaded. */
  readonly class?: string;
  /** Fallback text when there is no usable image (e.g., "JP"). The caller decides the format;
   * this primitive does not compute initials. */
  readonly initials?: string;
  /** Size axis: sm ≈ h-8 w-8 text-xs, md ≈ h-10 w-10 text-sm, lg ≈ h-12 w-12 text-base. */
  readonly size?: AvatarSize;
  /** Image URL. When absent, render the fallback directly (no `<img>`). */
  readonly src?: string;
  readonly testId?: string;
}

const sizeClasses: Record<AvatarSize, string> = {
  sm: 'h-8 w-8 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-12 w-12 text-base',
};

const sizeToIconSize: Record<AvatarSize, IconSize> = {
  sm: 'sm',
  md: 'md',
  lg: 'lg',
};

const containerBase =
  'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface-muted text-app-fg';

/** `<sb-avatar>`: an image with a text-initials fallback. */
export class AvatarElement extends HTMLElementBase {
  #config: AvatarConfiguration | null = null;
  /** The `src` whose load failed, keyed to the URL rather than the configuration object, so
   * re-applying an unchanged configuration never re-requests a known-bad image. */
  #failedSrc: string | null = null;

  public set configuration(config: AvatarConfiguration) {
    this.#config = config;
    if (config.testId) {
      this.setAttribute('data-testid', config.testId);
    } else {
      this.removeAttribute('data-testid');
    }
    this.#renderView();
  }

  public get configuration(): AvatarConfiguration | null {
    return this.#config;
  }

  public connectedCallback(): void {
    setDefaultDisplay(this, 'inline-flex');
    upgradeProperties(this, ['configuration']);
    if (this.#config) {
      if (this.#config.testId) {
        this.setAttribute('data-testid', this.#config.testId);
      }
      this.#renderView();
    }
  }

  #template(): TemplateResult {
    const config = this.#config;
    if (!config) return html`${nothing}`;

    const size = config.size ?? 'md';
    const alt = config.alt ?? '';
    const isMeaningful = alt.length > 0;
    // The sized, round, clipping container wraps both the image and the fallback, so an image
    // avatar is a sized circle, not an unsized/unclipped raw <img> (the size/rounded/overflow classes
    // must not live only on the fallback branch). Merged last with `config.class` per the override contract.
    const containerClasses = cn(containerBase, sizeClasses[size], config.class);

    // Image case: the <img> carries the accessible name itself (a meaningful `alt`, or `alt=""` for a
    // decorative image, which AT correctly ignores), so the wrapping container stays purely
    // presentational (no role / aria-*). Adding role="img"+aria-label here too would double up the
    // naming against the img's own alt. The `config.src &&` guard also narrows `src` to a definite
    // `string` for the binding (lit-analyzer rejects a `string | undefined`/`nothing`-sentinel `src`).
    if (config.src && config.src !== this.#failedSrc) {
      return html`<div class=${containerClasses}>
        <img
          alt=${alt}
          class="h-full w-full object-cover"
          decoding="async"
          loading="lazy"
          src=${config.src}
          @error=${this.#onImageError}
        />
      </div>`;
    }

    // Fallback case: initials text or the User icon (no inline SVG; see file header), in the same
    // sized container.
    const fallbackContent: TemplateResult = config.initials
      ? html`<span aria-hidden="true">${config.initials}</span>`
      : html`${icon('User', { size: sizeToIconSize[size] })}`;

    // ARIA: meaningful alt makes the container the named image (role="img" + aria-label) with its
    // inner content hidden; decorative hides the whole container from AT.
    if (isMeaningful) {
      return html`<div aria-label=${alt} class=${containerClasses} role="img">
        ${fallbackContent}
      </div>`;
    }
    return html`<div aria-hidden="true" class=${containerClasses}>${fallbackContent}</div>`;
  }

  readonly #onImageError = (event: Event): void => {
    // Read the failing element's own src so a late `error` from a superseded <img> cannot mark the
    // current src as failed.
    this.#failedSrc = (event.currentTarget as HTMLImageElement).getAttribute('src');
    this.#renderView();
  };

  #renderView(): void {
    render(this.#template(), this);
  }
}

/** StateBloom's default tag for the avatar (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag
 * to {@link defineAvatar} to register under another. */
export const AVATAR_DEFAULT_TAG = 'sb-avatar';

/**
 * Register {@link AvatarElement} under `tag` (default {@link AVATAR_DEFAULT_TAG}). Registration is
 * caller-invoked rather than a module-load side effect, so the module stays tree-shakeable; mirrors
 * @statebloom/view's `defineTooltip()`/`defineMenu()`. Guarded and idempotent via `defineElement`.
 */
export function defineAvatar(tag: `${string}-${string}` = resolveTag('avatar')): void {
  defineElement(tag, AvatarElement);
}

// The default-prefix tag, so `document.createElement('sb-avatar')` and `querySelector`
// return the element type. A host registering under another prefix declares its own.
declare global {
  interface HTMLElementTagNameMap {
    'sb-avatar': AvatarElement;
  }
}

// The `display` a custom element gives itself. A light-DOM element is `inline` until something says
// otherwise, and this package ships no stylesheet, so an element that needs a box writes an inline
// style on its own tag. An inline `display` beats the browser's `[hidden] { display: none }` rule, and
// written unconditionally it also overwrites what the host put there, so the write has to give way to
// both. That is the one job of this module.

/** The display each element asked for. */
const displays = new WeakMap<HTMLElement, string>();

/** One observer for every element; an element that is collected takes its registration with it. */
let observer: MutationObserver | undefined;

function sync(host: HTMLElement): void {
  const display = displays.get(host);
  if (display === undefined) return;
  // `hidden="until-found"` keeps the display: the browser hides the content, not the box, and
  // reads as the string `until-found` where it is supported.
  if ((host.hidden as unknown) === true) {
    if (host.style.display === display) host.style.display = '';
  } else if (host.style.display === '') {
    host.style.display = display;
  }
}

/**
 * Give a custom element's own tag an inline `display`, for a `connectedCallback`. Unlike a plain
 * `this.style.display = …` it lets the host win: a tag with the `hidden` attribute stays hidden, a
 * `display` the host wrote is kept, and the element's comes back when the host clears it (Vue's
 * `v-show` writes `none`, then the empty string). Call it again with another value to change it.
 *
 * ```ts
 * connectedCallback(): void {
 *   setDefaultDisplay(this, 'block');
 * }
 * ```
 */
export function setDefaultDisplay(host: HTMLElement, display: string): void {
  const previous = displays.get(host);
  displays.set(host, display);
  if (previous !== undefined && previous !== display && host.style.display === previous) {
    host.style.display = '';
  }
  sync(host);
  if (previous !== undefined) return;
  observer ??= new MutationObserver((records) => {
    for (const { target } of records) sync(target as HTMLElement);
  });
  observer.observe(host, { attributeFilter: ['hidden', 'style'] });
}

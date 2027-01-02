// `sb-avatar` around an `<img>` the author wrote (ADR-0041 §4, #1197), with the engine's own image
// loading.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AvatarElement, defineAvatar } from './avatar.js';

beforeAll(async () => {
  const sheet = document.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = new URL('../styles.css', import.meta.url).href;
  const loaded = Promise.withResolvers<Event>();
  sheet.onload = loaded.resolve;
  sheet.onerror = loaded.reject;
  document.head.append(sheet);
  await loaded.promise;
  defineAvatar('zw-avatar');
});
afterEach(() => document.body.replaceChildren());

const LOADS = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const FAILS = 'data:image/png;base64,AAAA';
const NO_SIZE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><circle cx="2" cy="2" r="2"/></svg>'
)}`;

function write(attributes: string, tag = 'initials="MO"'): AvatarElement {
  document.body.innerHTML = `<zw-avatar ${tag}><img ${attributes}></zw-avatar>`;
  return document.body.firstElementChild as AvatarElement;
}

const hiddenImage = (element: Element): boolean =>
  getComputedStyle(element.querySelector('img')!).display === 'none';

const fallback = (element: Element): Promise<void> =>
  vi.waitFor(() => expect(hiddenImage(element)).toBe(true));

const settled = (image: HTMLImageElement): Promise<unknown> =>
  image.decode().catch(() => undefined);

describe('an avatar around a written <img>', () => {
  it('shows the image and adds nothing', async () => {
    const element = write(`alt="Maya Okafor" src="${LOADS}"`);
    await settled(element.querySelector('img')!);
    await element.updateComplete;
    expect(element.querySelectorAll('img')).toHaveLength(1);
    expect(element.textContent).toBe('');
    expect(hiddenImage(element)).toBe(false);
    expect(element.hasAttribute('role')).toBe(false);
    expect(element.getBoundingClientRect().width).toBe(40);
  });

  it('replaces an image that fails with the named initials', async () => {
    const element = write(`alt="Maya Okafor" src="${FAILS}"`);
    await fallback(element);
    expect(element.textContent).toBe('MO');
    expect(element.getAttribute('role')).toBe('img');
    expect(element.getAttribute('aria-label')).toBe('Maya Okafor');
  });

  it('hides a decorative fallback from assistive technology', async () => {
    const element = write(`alt="" src="${FAILS}"`);
    await fallback(element);
    expect(element.getAttribute('aria-hidden')).toBe('true');
    expect(element.hasAttribute('role')).toBe(false);
  });

  it('replaces an image that had failed before the element was defined', async () => {
    const { promise, resolve } = Promise.withResolvers<Event>();
    document.body.innerHTML = `<zw-late-avatar initials="MO"><img alt="Maya" src="${FAILS}"></zw-late-avatar>`;
    const element = document.body.firstElementChild!;
    element.querySelector('img')!.addEventListener('error', resolve, { once: true });
    await promise;
    customElements.define('zw-late-avatar', class extends AvatarElement {});
    await fallback(element);
    expect(element.textContent).toBe('MO');
  });

  it('keeps an SVG image without a size that had loaded before the element was defined', async () => {
    document.body.innerHTML = `<zw-late-svg><img alt="Maya" src="${NO_SIZE}"></zw-late-svg>`;
    const element = document.body.firstElementChild!;
    const image = element.querySelector('img')!;
    await settled(image);
    customElements.define('zw-late-svg', class extends AvatarElement {});
    await settled(image);
    await new Promise((done) => setTimeout(done));
    expect(hiddenImage(element)).toBe(false);
  });

  it('shows the image again for a new src, written on the property or on the image', async () => {
    const element = write(`alt="Maya" src="${FAILS}"`);
    await fallback(element);
    element.src = LOADS;
    await element.updateComplete;
    expect(element.querySelector('img')!.getAttribute('src')).toBe(LOADS);
    expect(hiddenImage(element)).toBe(false);
    expect(element.textContent).toBe('');

    element.querySelector('img')!.setAttribute('src', FAILS);
    await fallback(element);
    element.querySelector('img')!.setAttribute('src', LOADS);
    await vi.waitFor(() => expect(hiddenImage(element)).toBe(false));
  });

  it('has no use for alt and src on the tag, and says so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const element = write(`alt="Maya" src="${LOADS}"`, 'alt="Other"');
    await element.updateComplete;
    await new Promise((done) => setTimeout(done));
    expect(element.alt).toBe('Maya');
    expect(warn.mock.calls.flat().join()).toContain('has "alt" set on the tag');
    warn.mockRestore();
  });
});

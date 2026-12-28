// The avatar's image fallback, driven by the engine's own image loading.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defineAvatar, type AvatarElement } from './avatar.js';

beforeAll(() => defineAvatar());
afterEach(() => document.body.replaceChildren());

function mount(src: string): AvatarElement {
  const element = document.createElement('sb-avatar') as AvatarElement;
  Object.assign(element, { alt: 'Maya Okafor', initials: 'MO', src });
  document.body.append(element);
  return element;
}

/** Waits, for as long as the test may take, until the browser has loaded or refused the image just mounted in
 * `element`, and the avatar has drawn what follows. */
async function settled(element: AvatarElement, outcome: 'error' | 'load'): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<Event>();
  element.querySelector('img')!.addEventListener(outcome, resolve, { once: true });
  await promise;
  await element.updateComplete;
}

describe('avatar with a real image load', () => {
  it('replaces an image that fails to load with the named initials', async () => {
    const element = mount('data:image/png;base64,AAAA');
    await settled(element, 'error');
    expect(element.querySelector('img')).toBeNull();
    expect(element.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('Maya Okafor');
    expect(element.textContent).toContain('MO');
  });

  it('shows a data:image/svg+xml image: safeUrl refuses data: for links, not for images', async () => {
    const src = `data:image/svg+xml,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><circle cx="24" cy="24" r="24"/></svg>'
    )}`;
    const element = mount(src);
    const image = element.querySelector('img')!;
    await settled(element, 'load');
    expect(image.naturalWidth).toBe(48);
    expect(element.querySelector('img')).toBe(image);
    expect(image.getAttribute('src')).toBe(src);
  });

  it('keeps an image that loads', async () => {
    const element = mount(
      'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
    );
    const image = element.querySelector('img')!;
    await settled(element, 'load');
    expect(image.naturalWidth).toBe(1);
    expect(element.querySelector('img')).toBe(image);
  });
});

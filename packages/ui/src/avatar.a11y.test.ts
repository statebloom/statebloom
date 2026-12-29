import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { render } from '@statebloom/view';
import { avatar, AvatarElement } from './avatar.js';

beforeAll(() => {
  if (!customElements.get('sb-avatar')) {
    customElements.define('sb-avatar', AvatarElement);
  }
});

afterEach(() => {
  document.body.replaceChildren();
});

type Options = Partial<
  Pick<AvatarElement, 'alt' | 'initials' | 'rootClass' | 'size' | 'src' | 'testId'>
>;

function mount(options: Options): AvatarElement {
  const el = document.createElement('sb-avatar');
  Object.assign(el, options);
  document.body.append(el);
  return el;
}

/** Fails the shown image and waits for the fallback. */
async function fail(el: AvatarElement): Promise<void> {
  el.querySelector('img')!.dispatchEvent(new Event('error'));
  await el.updateComplete;
}

describe('AvatarElement a11y', () => {
  it('renders an <img> with meaningful alt when src and alt are provided', () => {
    const el = mount({
      src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      alt: 'John Doe',
    });
    const img = el.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('alt')).toBe('John Doe');
    expect(img).toHaveAttribute('src');
  });

  it('renders an <img> with empty alt="" when src is provided but alt is empty', () => {
    const el = mount({
      src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      alt: '',
    });
    const img = el.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('alt')).toBe('');
  });

  it('renders an <img> with empty alt="" when src is provided but alt is not specified', () => {
    const el = mount({
      src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    });
    const img = el.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('alt')).toBe('');
  });

  it('wraps the <img> in a sized, rounded, clipping container (image variant is a sized circle)', () => {
    const el = mount({
      src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      alt: 'John Doe',
      size: 'lg',
    });
    const img = el.querySelector('img');
    expect(img).not.toBeNull();
    const container = img?.parentElement;
    expect(container?.className).toContain('sb:h-12');
    expect(container?.className).toContain('sb:w-12');
    expect(container?.className).toContain('sb:rounded-full');
    expect(container?.className).toContain('sb:overflow-hidden');
  });

  it('renders initials fallback with role=img and aria-label when no src but alt is meaningful', () => {
    const el = mount({ initials: 'JP', alt: 'John Pease' });
    const img = el.querySelector('img');
    const container = el.querySelector('[role="img"]');
    expect(img).toBeNull();
    expect(container).not.toBeNull();
    expect(container).toHaveAttribute('aria-label', 'John Pease');
    const initialsSpan = container?.querySelector('[aria-hidden="true"]');
    expect(initialsSpan?.textContent).toBe('JP');
  });

  it('renders initials fallback decoratively (aria-hidden) when no src and no alt', () => {
    const el = mount({ initials: 'JP' });
    const img = el.querySelector('img');
    const fallback = el.querySelector('[aria-hidden="true"]');
    expect(img).toBeNull();
    expect(fallback).not.toBeNull();
    expect(fallback?.textContent?.trim()).toBe('JP');
  });

  it('renders User icon fallback with role=img and aria-label when no src, no initials, but alt is meaningful', () => {
    const el = mount({ alt: 'John Pease' });
    const img = el.querySelector('img');
    const container = el.querySelector('[role="img"]');
    const initialsSpan = container?.querySelector('span');
    const iconSvg = container?.querySelector('svg');
    expect(img).toBeNull();
    expect(container).not.toBeNull();
    expect(container).toHaveAttribute('aria-label', 'John Pease');
    expect(initialsSpan).toBeNull(); // No initials span when no initials provided
    expect(iconSvg).not.toBeNull(); // Icon SVG should be present
  });

  it('renders User icon fallback decoratively when no src, no initials, no alt', () => {
    const el = mount({});
    const img = el.querySelector('img');
    const fallback = el.querySelector('[aria-hidden="true"]');
    expect(img).toBeNull();
    expect(fallback).not.toBeNull();
  });

  it('shows fallback (initials) when image fails to load', async () => {
    const el = mount({
      src: 'https://example.com/nonexistent.png',
      initials: 'JP',
      alt: 'John Pease',
    });
    expect(el.querySelector('img')).not.toBeNull();

    await fail(el);

    // After the error, the image is gone and the fallback shows
    const img = el.querySelector('img');
    const container = el.querySelector('[role="img"]');
    expect(img).toBeNull();
    expect(container).not.toBeNull();
    expect(container?.textContent).toContain('JP');
  });

  it('tries again when src changes', async () => {
    const el = mount({ src: 'https://example.com/nonexistent.png', initials: 'JP' });
    await fail(el);

    el.src =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    await el.updateComplete;

    const newImg = el.querySelector('img');
    expect(newImg).not.toBeNull();
  });

  it('applies size classes to the container', () => {
    const el = mount({ size: 'lg' });
    const container = el.querySelector('[aria-hidden="true"]');
    expect(container?.className).toContain('sb:h-12');
    expect(container?.className).toContain('sb:w-12');
  });

  it('defaults to md size when not specified', () => {
    const el = mount({});
    const container = el.querySelector('[aria-hidden="true"]');
    expect(container?.className).toContain('sb:h-10');
    expect(container?.className).toContain('sb:w-10');
  });

  it('applies sm size classes when size=sm', () => {
    const el = mount({ size: 'sm' });
    const container = el.querySelector('[aria-hidden="true"]');
    expect(container?.className).toContain('sb:h-8');
    expect(container?.className).toContain('sb:w-8');
  });

  it('merges custom class via override contract', () => {
    const el = mount({ rootClass: 'custom-class' });
    const container = el.querySelector('[aria-hidden="true"]');
    expect(container?.className).toContain('custom-class');
  });

  it('renders with data-testid when provided', () => {
    const el = mount({ testId: 'avatar-test' });
    expect(el.querySelector('[data-testid="avatar-test"]')).not.toBeNull();
  });
});

describe('AvatarElement image failure memo', () => {
  const cfg = { alt: 'Jo', initials: 'JP', src: 'https://example.invalid/broken.png' };

  it('writing the same failed src again creates no <img> element', async () => {
    const el = mount(cfg);
    await fail(el);
    expect(el.querySelector('img')).toBeNull();
    for (let i = 0; i < 3; i += 1) {
      Object.assign(el, cfg);
      await el.updateComplete;
      expect(el.querySelector('img')).toBeNull();
    }
  });

  it('a different src still retries once', async () => {
    const el = mount(cfg);
    await fail(el);
    el.src = 'https://example.invalid/other.png';
    await el.updateComplete;
    expect(el.querySelector('img')).not.toBeNull();
    await fail(el);
    expect(el.querySelector('img')).toBeNull();
  });

  it('the <img> loads lazily and decodes asynchronously', () => {
    const el = mount(cfg);
    const img = el.querySelector('img')!;
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(img.getAttribute('decoding')).toBe('async');
  });
});

describe('avatar()', () => {
  it('returns the registered tag with the options set', () => {
    render(avatar({ alt: 'Jo', initials: 'JP' }), document.body);
    expect(document.querySelector('sb-avatar [role="img"]')!.textContent.trim()).toBe('JP');
  });
});

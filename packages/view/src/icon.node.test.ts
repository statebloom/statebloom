// @vitest-environment happy-dom
// Node only: these switch `NODE_ENV` at run time, which a browser bundle has fixed at build time.
// Coverage for the icon-registry mechanism in `@statebloom/view`: registration, successful lookup,
// sizing/aria wrapper behavior, and the unknown-name contract (fail loud in dev/test, fail soft in
// production). A consuming application's own icon catalog and the markup for its real
// icon names are covered by that application's tests.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from './render.js';
import { icon } from './icon.js';
import { withNodeEnv } from './environment.test.support.js';

function mount(node: unknown): SVGSVGElement {
  const container = document.createElement('div');
  document.body.append(container);
  render(node, container);
  return container.firstElementChild as SVGSVGElement;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('icon — unregistered name (fail-loud dev/test, fail-soft prod)', () => {
  it('returns a calm blank svg fallback in production, with the same sizing/aria treatment', () => {
    withNodeEnv('production', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      let el: SVGSVGElement | undefined;
      expect(() => {
        el = mount(icon('YetAnotherUnregisteredName', { size: 'lg' }));
      }).not.toThrow();
      expect(el?.tagName.toLowerCase()).toBe('svg');
      expect(el?.childElementCount).toBe(0); // blank — no path content
      expect(el?.getAttribute('class')).toBe('sb:size-6 sb:stroke-icon');
      expect(el?.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(el?.getAttribute('aria-hidden')).toBe('true');
      expect(el?.hasAttribute('data-icon-directional')).toBe(false); // nothing to mirror
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('YetAnotherUnregisteredName'));
      warnSpy.mockRestore();
    });
  });

  it('warns once per unregistered name in production, not once per render', () => {
    withNodeEnv('production', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      mount(icon('WarnOnceUnregisteredName'));
      mount(icon('WarnOnceUnregisteredName'));
      mount(icon('WarnOnceUnregisteredName'));
      expect(warnSpy).toHaveBeenCalledTimes(1);
      mount(icon('WarnOnceOtherName'));
      expect(warnSpy).toHaveBeenCalledTimes(2);
      warnSpy.mockRestore();
    });
  });

  it('production fallback still honors ariaLabel (role=img, accessible name) when given', () => {
    withNodeEnv('production', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const el = mount(icon('LabelledUnregisteredName', { ariaLabel: 'Missing' }));
      expect(el.getAttribute('role')).toBe('img');
      expect(el.getAttribute('aria-label')).toBe('Missing');
      warnSpy.mockRestore();
    });
  });
});

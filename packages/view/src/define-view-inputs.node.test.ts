// @vitest-environment happy-dom
// Node only: these switch `NODE_ENV` at run time, which a browser bundle has fixed at build time.
// defineView input channels: attribute-backed `props`, validated declarations, rich `properties`
// and the reserved-name guard.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, freshTag as statebloomFreshTag, mountElement } from '@statebloom/testing';
import { html } from 'lit-html';
import { defineView, type ViewPropDeclaration } from './define-view.js';
import { withNodeEnv } from './environment.test.support.js';

const freshTag = (): `${string}-${string}` => statebloomFreshTag('sb-test-view');

// Fixtures connect through `mountElement(el, { parent: document.body })` so `cleanup()` removes
// them — see define-view.test.ts's header for why.
afterEach(cleanup);

// Validated, configurable attribute-backed inputs. `props` accepts a per-key union: the bare
// default (AC6, proven above) or a richer `ViewPropDeclaration` carrying
// `parse`/`validate`/`attribute`/`reflect`/`stringify`, all optional.
describe('defineView — validated attribute-backed inputs', () => {
  it('falls back to the declared default and warns (does not throw) in production for an invalid attribute (AC4 fail-soft)', () => {
    withNodeEnv('production', () => {
      const tag = freshTag();
      defineView({
        tag,
        props: { volume: { default: 50 } satisfies ViewPropDeclaration<number> },
        state: () => ({}),
        template: (_s, { volume }) => html`<span class="v">${volume()}</span>`,
      });
      const el = document.createElement(tag);
      mountElement(el, { parent: document.body });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      expect(() => el.setAttribute('volume', 'not-a-number')).not.toThrow();

      expect(el.querySelector('.v')?.textContent).toBe('50');
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toContain('volume'); // names the attribute
      warn.mockRestore();
    });
  });

  it('keeps a non-finite number written to a reflected property in production, without a warning (#860)', () => {
    withNodeEnv('production', () => {
      const tag = freshTag();
      defineView({
        tag,
        props: { limit: { default: 10, reflect: true } satisfies ViewPropDeclaration<number> },
        state: () => ({}),
        template: (_s, { limit }) => html`<span class="v">${limit()}</span>`,
      });
      const el = document.createElement(tag) as HTMLElement & { limit: number };
      mountElement(el, { parent: document.body });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      for (const value of [Number.POSITIVE_INFINITY, Number.NaN]) {
        el.limit = value;
        expect([el.limit, el.getAttribute('limit')]).toEqual([value, String(value)]);
        expect(el.querySelector('.v')?.textContent).toBe(String(value));
      }
      expect(warn).not.toHaveBeenCalled();

      el.setAttribute('limit', 'Infinity');
      expect(el.limit).toBe(10);
      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    });
  });
});

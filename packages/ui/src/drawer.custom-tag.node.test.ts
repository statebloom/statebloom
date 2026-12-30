/** @vitest-environment happy-dom */
// Runs in Node: a second copy of the element's module graph needs `vi.resetModules()`, which Browser
// Mode cannot do once a module has been imported.
import { afterEach, describe, expect, it, vi } from 'vitest';
import './drawer.js';

afterEach(() => {
  document.body.replaceChildren();
});

// `customElements.define` rejects one constructor under a second tag with `NotSupportedError`, and
// importing `openDrawer()` then opening it registers `DialogElement` as `sb-dialog`. A fresh module
// graph (hence the dynamic import after `vi.resetModules()`) supplies a second `DialogElement`
// constructor, which the registry accepts under the custom tag. That second copy of
// `@statebloom/view` emits its expected duplicate-runtime warning, silenced here.
describe('openDrawer() tag', () => {
  it('renders into the element named by a non-default `tag`', async () => {
    const { openDrawer } = await import('./drawer.js');
    openDrawer({ onClose: () => {}, placement: 'inline-end', heading: 'Default' }).dispose();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.resetModules();
    const fresh = await import('./drawer.js');
    warn.mockRestore();
    fresh.openDrawer({
      onClose: () => {},
      placement: 'inline-end',
      tag: 'x-side-panel',
      heading: 'Tagged',
    });
    const host = document.body.querySelector<HTMLElement>('x-side-panel');
    expect(customElements.get('x-side-panel')).toBeDefined();
    expect(host?.querySelector('dialog')).not.toBeNull();
    expect(host?.querySelector('h2')?.textContent).toContain('Tagged');
    expect(document.body.querySelector('sb-dialog')).toBeNull();
  });
});

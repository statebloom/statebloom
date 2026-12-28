// @vitest-environment happy-dom
// The frame around a section: the keyboard table sits under the demo, and only for a section that
// has keys.
import { render } from '@statebloom/view';
import { describe, expect, it } from 'vitest';
import { sectionFrame } from './frame.js';
import type { GallerySection } from './section.js';

function make(keys?: GallerySection['keys']): GallerySection {
  return {
    group: 'Navigation',
    id: 'tabs',
    module: '@statebloom/ui/tabs',
    render: () => {
      throw new Error('not rendered');
    },
    summary: 'A tab strip.',
    title: 'Tabs',
    ...(keys === undefined ? {} : { keys }),
  };
}

function frame(section: GallerySection): HTMLElement {
  const host = document.createElement('div');
  render(sectionFrame(section), host);
  return host;
}

describe('sectionFrame', () => {
  it('renders a keys table named "Keyboard" after the demo, one row per key', () => {
    const host = frame(
      make([
        { action: 'Select the next tab.', keys: 'Arrow Right' },
        { action: 'Select the first tab.', keys: 'Home' },
      ])
    );
    const demo = host.querySelector('.gallery-demo');
    const table = host.querySelector('table');
    expect(table).not.toBeNull();
    expect(demo?.nextElementSibling?.contains(table)).toBe(true);
    const heading = host.querySelector('#tabs-keys');
    expect(heading?.textContent).toBe('Keyboard');
    expect(table?.getAttribute('aria-labelledby')).toBe('tabs-keys');
    const rows = [...host.querySelectorAll('tbody tr')].map((row) => [
      row.querySelector('th kbd')?.textContent,
      row.querySelector('td')?.textContent,
    ]);
    expect(rows).toEqual([
      ['Arrow Right', 'Select the next tab.'],
      ['Home', 'Select the first tab.'],
    ]);
    expect([...host.querySelectorAll('thead th')].map((th) => th.getAttribute('scope'))).toEqual([
      'col',
      'col',
    ]);
  });

  it('renders no table for a section without keys', () => {
    const host = frame(make());
    expect(host.querySelector('table')).toBeNull();
    expect(host.querySelector('.gallery-demo')).not.toBeNull();
  });
});

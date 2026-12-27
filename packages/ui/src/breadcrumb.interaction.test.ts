// Documented interactions of the breadcrumb, driven with real input in each engine.
import './test-setup.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from '@statebloom/view/view';
import { breadcrumb } from './breadcrumb.js';
import { between, tab } from './tab.test.support.js';

afterEach(() => document.body.replaceChildren());

function mount(onClick: () => void): HTMLAnchorElement {
  const host = document.createElement('div');
  // A followed link would navigate the test frame away.
  host.addEventListener('click', (event) => event.preventDefault());
  document.body.append(host);
  render(
    breadcrumb({
      items: [
        { href: '#home', label: 'Home' },
        { href: '#projects', label: 'Projects' },
        { href: '#report', label: 'Report' },
      ],
      onItemActivate: onClick,
    }),
    host
  );
  return host.querySelector('a')!;
}

describe('breadcrumb with real input', () => {
  it('a click follows a crumb', async () => {
    const onClick = vi.fn();
    await userEvent.click(mount(onClick));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('Enter follows the focused crumb', async () => {
    const onClick = vi.fn();
    mount(onClick).focus();
    await userEvent.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('a click on a crumb with a javascript: URL runs nothing', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ran: string[] = [];
    Object.assign(window, { crumbProbe: (name: string) => void ran.push(name) });
    const host = document.createElement('div');
    // The same URL in a plain link, clicked second: it proves that the engine runs such a URL here,
    // and that it has had time to.
    const control = document.createElement('a');
    control.href = 'javascript:void crumbProbe("control")';
    control.textContent = 'Control';
    document.body.append(host, control);
    render(
      breadcrumb({
        items: [
          { href: '\u0001Java\tScript:void crumbProbe("crumb")', label: 'Synced' },
          { href: '#report', label: 'Report' },
        ],
      }),
      host
    );
    await userEvent.click(host.querySelector('li')!.firstElementChild!);
    await userEvent.click(control);
    await vi.waitFor(() => expect(ran).toContain('control'));
    expect(ran).toEqual(['control']);
    vi.restoreAllMocks();
  });

  it('Tab and Shift+Tab move between the links', async () => {
    const home = mount(() => {});
    const host = home.closest('div')!;
    const report = host.querySelectorAll('a')[1]!;
    const { after, before } = between(host);
    before.focus();
    for (const stop of [home, report, after]) {
      await tab();
      expect(document.activeElement).toBe(stop);
    }
    await tab({ shift: true });
    expect(document.activeElement).toBe(report);
  });
});

// `<sb-app-shell>` and `<sb-side-nav>`: what a host that changes their children relies on. How they look
// and work with the keyboard is in app-shell.browser.test.ts.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { html, render } from '@statebloom/view';
import { appShell, defineAppShell, type AppShellElement } from './app-shell.js';
import { renderInto, taskEnd } from './declared.test.support.js';
import { loadStyles } from './elements.test.support.js';
import { defineSideNav, sideNav } from './side-nav.js';

beforeAll(async () => {
  await loadStyles();
  defineAppShell();
  defineSideNav();
});
afterEach(() => document.body.replaceChildren());

const MARKUP =
  '<header>Acme</header><nav aria-label="Main"><a href="#a">A</a></nav><main>Page</main>';

/** A shell narrow enough for the button, or wide enough for the column. */
function mount(markup = MARKUP, width = '320px'): AppShellElement {
  const host = document.createElement('div');
  host.style.width = width;
  host.innerHTML = `<sb-app-shell>${markup}</sb-app-shell>`;
  document.body.append(host);
  return host.querySelector('sb-app-shell')!;
}
const toggleOf = (shell: Element): HTMLElement | null =>
  shell.querySelector('[data-app-shell-toggle]');

describe('<sb-app-shell>', () => {
  it('puts one node before the header and leaves the author’s children alone', () => {
    const shell = mount();
    const names = [...shell.children].map((child) => child.localName);
    expect(names).toEqual(['div', 'header', 'nav', 'main']);
    expect(shell.querySelector('header')!.outerHTML).toBe('<header>Acme</header>');
    expect(shell.querySelector('main')!.outerHTML).toBe('<main>Page</main>');
    expect(toggleOf(shell)).toHaveAccessibleName('Menu');
    expect(toggleOf(shell)).toHaveAttribute('aria-controls', shell.querySelector('nav')!.id);
  });

  it('has no button in the wide form', () => {
    const shell = mount(MARKUP, '1000px');
    expect(toggleOf(shell)).toBeNull();
    expect(shell.querySelector('nav')).not.toHaveAttribute('popover');
  });

  /** Long enough for the browser to have laid out and reported every size. */
  async function frames(): Promise<void> {
    for (let count = 0; count < 3; count += 1) {
      const { promise, resolve } = Promise.withResolvers<void>();
      requestAnimationFrame(() => resolve());
      await promise;
    }
  }
  const expectNarrow = (shell: AppShellElement): void => {
    expect(toggleOf(shell)).toHaveAccessibleName('Menu');
    expect(shell.querySelector('main')!.getBoundingClientRect().width).toBe(320);
  };

  it('takes the narrow form when a hidden parent shows it', async () => {
    const host = document.createElement('div');
    host.style.cssText = 'display: none; width: 320px';
    host.innerHTML = `<sb-app-shell>${MARKUP}</sb-app-shell>`;
    document.body.append(host);
    await frames();
    host.style.display = '';
    await frames();
    expectNarrow(host.querySelector('sb-app-shell')!);
  });

  it('takes the narrow form when hidden is taken off its tag', async () => {
    const host = document.createElement('div');
    host.style.width = '320px';
    host.innerHTML = `<sb-app-shell hidden>${MARKUP}</sb-app-shell>`;
    document.body.append(host);
    const shell = host.querySelector('sb-app-shell')!;
    await frames();
    shell.hidden = false;
    await frames();
    expectNarrow(shell);
  });

  it('takes the form of a width that changed while it was hidden, and keeps its own until then', async () => {
    const shell = mount(MARKUP, '1000px');
    const host = shell.parentElement!;
    await frames();
    expect(toggleOf(shell)).toBeNull();
    host.style.display = 'none';
    await frames();
    host.style.width = '320px';
    await frames();
    expect(toggleOf(shell)).toBeNull();
    host.style.display = '';
    await frames();
    expectNarrow(shell);

    host.style.display = 'none';
    await frames();
    expect(toggleOf(shell)).not.toBeNull();
    host.style.cssText = 'width: 1000px';
    await frames();
    expect(toggleOf(shell)).toBeNull();
  });

  it('shows the button in a row of its own without a header', () => {
    const shell = mount('<nav aria-label="Main"></nav><main>Page</main>');
    const button = toggleOf(shell)!.getBoundingClientRect();
    expect(button.height).toBeGreaterThan(0);
    expect(shell.querySelector('main')!.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      button.bottom
    );
  });

  it('takes a <nav> that is replaced or comes later, and gives the old one back', async () => {
    const shell = mount('<main>Page</main>');
    expect(toggleOf(shell)).toBeNull();
    const nav = document.createElement('nav');
    nav.id = 'pages';
    shell.prepend(nav);
    await taskEnd();
    expect(toggleOf(shell)).toHaveAttribute('aria-controls', 'pages');
    expect(nav).toHaveAttribute('popover');
    const next = document.createElement('nav');
    nav.replaceWith(next);
    await taskEnd();
    expect(nav).not.toHaveAttribute('popover');
    expect(next).toHaveAttribute('popover');
    expect(toggleOf(shell)).toHaveAttribute('aria-controls', next.id);
  });

  it('puts its node back when the host replaces all children', async () => {
    const shell = mount();
    shell.innerHTML = MARKUP;
    await taskEnd();
    expect(shell.firstElementChild!.contains(toggleOf(shell))).toBe(true);
    expect(shell.children).toHaveLength(4);
  });

  it('keeps the <nav> and works again after a move', async () => {
    const shell = mount();
    const nav = shell.querySelector('nav')!;
    toggleOf(shell)!.click();
    await expect.poll(() => toggleOf(shell)!.getAttribute('aria-expanded')).toBe('true');
    document.body.append(shell.parentElement!);
    expect(shell.querySelector('nav')).toBe(nav);
    expect(nav.matches(':popover-open')).toBe(false);
    expect(toggleOf(shell)).toHaveAttribute('aria-expanded', 'false');
    toggleOf(shell)!.click();
    expect(nav.matches(':popover-open')).toBe(true);
  });

  it('says collapsed before Escape returns the focus to the button', async () => {
    const shell = mount();
    await userEvent.click(toggleOf(shell)!);
    await expect.poll(() => toggleOf(shell)!.getAttribute('aria-expanded')).toBe('true');
    shell.querySelector('a')!.focus();
    const toggle = toggleOf(shell)!;
    // While the panel shows, a browser takes the state from it if the button has `popovertarget`.
    const collapsed = () =>
      toggle.ariaExpanded === 'false' && !toggle.hasAttribute('popovertarget');
    const steps: string[] = [];
    // A frame has to pass in between: a screen reader is told of a new state later than of the focus.
    window.addEventListener(
      'keydown',
      () => requestAnimationFrame(() => steps.push(`frame, collapsed: ${collapsed()}`)),
      { once: true }
    );
    toggle.addEventListener('focus', () => steps.push(`focus, collapsed: ${collapsed()}`));
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => steps).toEqual(['frame, collapsed: true', 'focus, collapsed: true']);
    expect(shell.querySelector('nav')!.matches(':popover-open')).toBe(false);
    await expect.poll(() => toggle.hasAttribute('popovertarget')).toBe(true);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('gives the <nav> back when it is removed', () => {
    const shell = mount();
    const nav = shell.querySelector('nav')!;
    shell.remove();
    expect(nav).not.toHaveAttribute('popover');
  });
});

describe('<sb-side-nav>', () => {
  const groups = `<ul>
    <li><a id="home" href="#home">Home</a></li>
    <li><details id="outer"><summary>Reports</summary><ul>
      <li><details id="inner"><summary>Money</summary><ul>
        <li><a id="costs" href="#costs" aria-current="page">Costs</a></li></ul></details></li>
    </ul></details></li></ul>`;
  function links(): HTMLElement {
    const element = document.createElement('sb-side-nav');
    element.innerHTML = groups;
    document.body.append(element);
    return element;
  }
  const byId = (id: string): HTMLElement => document.getElementById(id)!;
  const isOpen = (id: string): boolean => (byId(id) as HTMLDetailsElement).open;

  it('marks the current link and opens every group around it at once', () => {
    links();
    expect(byId('costs')).toHaveAttribute('data-current');
    expect(byId('home')).not.toHaveAttribute('data-current');
    expect([isOpen('outer'), isOpen('inner')]).toEqual([true, true]);
  });

  it('follows aria-current, and opens no group the user closed', async () => {
    const element = links();
    (byId('outer') as HTMLDetailsElement).open = false;
    element.setAttribute('test-id', 'links');
    await taskEnd();
    expect(isOpen('outer')).toBe(false);

    byId('costs').removeAttribute('aria-current');
    byId('home').setAttribute('aria-current', 'page');
    await taskEnd();
    expect([...element.querySelectorAll('[data-current]')]).toEqual([byId('home')]);
    expect(isOpen('outer')).toBe(false);

    byId('home').setAttribute('aria-current', 'false');
    byId('costs').setAttribute('aria-current', 'page');
    await taskEnd();
    expect([...element.querySelectorAll('[data-current]')]).toEqual([byId('costs')]);
    expect(isOpen('outer')).toBe(true);
  });
});

describe('appShell() and sideNav()', () => {
  it('render their children in place, and update them', async () => {
    const view = (current: string) =>
      appShell(
        { testId: 'shell' },
        html`<header>Acme</header>
          <nav aria-label="Main">
            ${sideNav(
              {},
              ['a', 'b'].map(
                (id) =>
                  html`<a id=${id} href="#x" aria-current=${id === current ? 'page' : 'false'}
                    >${id}</a
                  >`
              )
            )}
          </nav>`,
        html`<main>${current}</main>`
      );
    const host = renderInto(view('a'));
    const nav = host.querySelector('nav');
    const shell = host.querySelector('sb-app-shell')!;
    expect(shell).toHaveAttribute('data-testid', 'shell');
    render(view('b'), host);
    await taskEnd();
    expect(host.querySelector('nav')).toBe(nav);
    expect(host.querySelector('main')).toHaveTextContent('b');
    expect(host.querySelector('[data-current]')!.id).toBe('b');
    expect(shell.firstElementChild!.nextElementSibling!.localName).toBe('header');
  });
});

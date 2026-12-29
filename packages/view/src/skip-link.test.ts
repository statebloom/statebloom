// Coverage for the skip-to-content link (WCAG 2.4.1 Bypass Blocks).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { skipLink } from './skip-link.js';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('skipLink', () => {
  it('renders an anchor pointed at the given fragment with the given label', () => {
    const link = skipLink({ href: '#main-content', label: 'Skip to content' });
    expect(link.tagName).toBe('A');
    expect(link.getAttribute('href')).toBe('#main-content');
    expect(link.textContent).toBe('Skip to content');
  });

  it('is hidden until focused (visuallyHiddenClass focusable mode)', () => {
    const link = skipLink({ href: '#main-content', label: 'Skip to content' });
    expect(link.className).toContain('sb:sr-only');
    expect(link.className).toContain('sb:focus:not-sr-only');
  });

  it('exposes the same focus-indicator contract as other StateBloom controls', () => {
    const link = skipLink({ href: '#main-content', label: 'Skip to content' });
    expect(link.className).toContain('sb:focus-visible:ring-focus');
    expect(link.className).toContain('sb:focus-visible:ring-focus-ring');
  });

  it('appends a consumer `class` override last (§2522 override contract)', () => {
    const link = skipLink({ class: 'extra-class', href: '#main-content', label: 'Skip' });
    expect(link.className.endsWith('extra-class')).toBe(true);
  });

  it('moves focus directly into the target landmark on activation, without navigating', () => {
    const main = document.createElement('main');
    main.id = 'main-content';
    main.setAttribute('tabindex', '-1');
    document.body.append(main);
    const link = skipLink({ href: '#main-content', label: 'Skip to content' });
    document.body.append(link);

    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    expect(document.activeElement).toBe(main);
  });

  it('preventDefaults the click so the browser does not also perform its own fragment navigation', () => {
    const main = document.createElement('main');
    main.id = 'main-content';
    main.setAttribute('tabindex', '-1');
    document.body.append(main);
    const link = skipLink({ href: '#main-content', label: 'Skip to content' });
    document.body.append(link);

    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    const preventDefault = vi.spyOn(event, 'preventDefault');
    link.dispatchEvent(event);
    expect(preventDefault).toHaveBeenCalled();
  });

  it('focuses and scrolls to a target without a tabindex, on this page even under a <base href>', async () => {
    const base = document.createElement('base');
    base.href = '/elsewhere/';
    const main = document.createElement('main');
    main.id = 'main-content';
    main.style.marginTop = '5000px';
    main.style.height = '5000px';
    const link = skipLink({ href: '#main-content', label: 'Skip to content' });
    document.body.append(link, main);
    document.head.append(base);
    // Runs after the link's own handler: a navigation it left to the browser would leave the test page.
    let prevented = false;
    document.addEventListener(
      'click',
      (event) => {
        prevented = event.defaultPrevented;
        event.preventDefault();
      },
      { once: true }
    );
    link.focus();
    await userEvent.keyboard('{Enter}');
    base.remove();

    expect(prevented).toBe(true);
    expect(document.activeElement).toBe(main);
    expect(Math.abs(main.getBoundingClientRect().top)).toBeLessThan(2);
    link.focus();
    expect(main.hasAttribute('tabindex')).toBe(false);
    window.scrollTo(0, 0);
  });

  it('writes no link for a URL that could run script', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const href = 'java\nscript:window.__skipLinkRan = true';
    const link = skipLink({ href, label: 'Skip to content' });
    // A target the click handler would find, were there one.
    const target = document.createElement('main');
    target.id = href;
    const after = document.createElement('button');
    document.body.append(link, after, target);

    expect(link.hasAttribute('href')).toBe(false);
    expect(link.textContent).toBe('Skip to content');
    await userEvent.tab();
    expect(document.activeElement).not.toBe(link);
    after.focus();
    link.click();
    expect(document.activeElement).toBe(after);
    expect(window).not.toHaveProperty('__skipLinkRan');
    vi.restoreAllMocks();
  });

  it('is a no-op — never a throw — when the target does not exist in the document', () => {
    const link = skipLink({ href: '#nonexistent', label: 'Skip to content' });
    document.body.append(link);
    expect(() =>
      link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    ).not.toThrow();
  });

  it('does not call target.focus a second time or throw when clicked repeatedly', () => {
    const main = document.createElement('main');
    main.id = 'main-content';
    main.setAttribute('tabindex', '-1');
    document.body.append(main);
    const link = skipLink({ href: '#main-content', label: 'Skip to content' });
    document.body.append(link);

    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    expect(document.activeElement).toBe(outside);

    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(main);
  });
});

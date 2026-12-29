// @vitest-environment happy-dom
// What `startRouter` mounts and keeps across navigations, and what a lazy route does when it loads,
// is overtaken or fails. Focus and title are covered by examples/router-demo, and scroll restoration
// and the announcement by start-router.browser.test.ts.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryNavigator } from './navigator.js';
import { startRouter, type StartRouterOptions } from './start-router.js';

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const log: string[] = [];
const view = (name: string) => (container: HTMLElement) => {
  log.push(`+${name}`);
  const heading = document.createElement('h1');
  heading.textContent = name;
  container.append(heading);
  return () => {
    log.push(`-${name}`);
    heading.remove();
  };
};

function start(options: Partial<StartRouterOptions> & Pick<StartRouterOptions, 'routes'>) {
  log.length = 0;
  const navigator = createMemoryNavigator(['/']);
  const container = document.createElement('main');
  document.body.append(container);
  stop = startRouter({
    navigator,
    container,
    title: (match) => match?.pathname ?? '?',
    ...options,
  });
  return { navigator, container };
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('startRouter', () => {
  it('keeps a layout and a leaf for as long as the branch has them', () => {
    const layout = (container: HTMLElement) => {
      log.push('+layout');
      const outlet = document.createElement('div');
      container.append(outlet);
      return { outlet, dispose: () => (log.push('-layout'), outlet.remove()) };
    };
    const { navigator } = start({
      routes: [
        { path: '/', mount: view('home') },
        { path: '/a', layout, children: [{ path: ':id', mount: view('item') }] },
      ],
    });
    navigator.navigate('/a/1');
    navigator.navigate('/a/1?sort=name');
    navigator.navigate('/a/2');
    navigator.navigate('/');
    expect(log).toEqual([
      '+home',
      '-home',
      '+layout',
      '+item',
      '-item',
      '+item',
      '-item',
      '-layout',
      '+home',
    ]);
  });

  it('keeps the old view until a lazy one has loaded, and drops one that is overtaken', async () => {
    const loads: Array<() => void> = [];
    const lazy = () =>
      new Promise<{ mount: ReturnType<typeof view> }>((resolve) => {
        loads.push(() => resolve({ mount: view('late') }));
      });
    const { navigator, container } = start({
      routes: [
        { path: '/', mount: view('home') },
        { path: '/late', lazy },
      ],
    });
    navigator.navigate('/late');
    expect(container.textContent).toBe('home');
    navigator.navigate('/');
    loads[0]!();
    await tick();
    expect(container.textContent).toBe('home');
    navigator.navigate('/late');
    loads[1]!();
    await tick();
    expect(container.textContent).toBe('late');
    expect(document.activeElement?.textContent).toBe('late');
  });

  it('mounts `loadError` and reports a module that fails to load, then tries again', async () => {
    const report = vi.fn();
    vi.stubGlobal('reportError', report);
    const failure = new Error('offline');
    const lazy = vi.fn(() => Promise.reject(failure));
    const { navigator, container } = start({
      routes: [
        { path: '/', mount: view('home') },
        { path: '/late', lazy },
      ],
      loadError: view('failed'),
    });
    navigator.navigate('/late');
    await tick();
    expect(container.textContent).toBe('failed');
    expect(report).toHaveBeenCalledWith(failure);
    navigator.navigate('/');
    navigator.navigate('/late');
    await tick();
    expect(lazy).toHaveBeenCalledTimes(2);
  });

  it('follows a link, and stops when it is disposed', () => {
    const { navigator, container } = start({
      routes: [
        { path: '/', mount: view('home') },
        { path: '/b', mount: view('b') },
      ],
    });
    const link = document.createElement('a');
    document.body.append(link);
    link.href = `${location.origin}/b`;
    link.click();
    expect(navigator.getLocation().pathname).toBe('/b');
    stop!();
    stop = undefined;
    expect(container.childElementCount).toBe(0);
    navigator.navigate('/');
    expect(container.childElementCount).toBe(0);
  });
});

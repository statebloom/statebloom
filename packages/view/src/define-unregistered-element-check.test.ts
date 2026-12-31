import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_TAG_PREFIX, setTagPrefix } from './define-element.js';
import {
  installUnregisteredElementCheck,
  resetUnregisteredElementCheckState,
  unregisteredElementMessage,
} from './define-unregistered-element-check.js';

// A manually-driven deferral: the installer schedules its warn re-check here; the test flushes it
// exactly when it wants, making the boot-registration race (AC4) deterministic instead of clock-bound.
function manualDefer(): { defer: (cb: () => void) => void; flush: () => void } {
  const queue: Array<() => void> = [];
  return {
    defer: (cb) => {
      queue.push(cb);
    },
    flush: () => {
      for (const cb of queue.splice(0)) cb();
    },
  };
}

// Let a microtask (whenDefined().then) and the async MutationObserver callback run.
function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

const uninstalls: Array<() => void> = [];
function install(options: Parameters<typeof installUnregisteredElementCheck>[0]): () => void {
  const uninstall = installUnregisteredElementCheck(options);
  uninstalls.push(uninstall);
  return uninstall;
}

let warns: string[];
beforeEach(() => {
  warns = [];
  resetUnregisteredElementCheckState();
  document.body.innerHTML = '';
});
afterEach(() => {
  for (const uninstall of uninstalls.splice(0)) uninstall();
  resetUnregisteredElementCheckState();
  setTagPrefix(DEFAULT_TAG_PREFIX);
  document.body.innerHTML = '';
});

const warn = (message: string): void => {
  warns.push(message);
};

describe('installUnregisteredElementCheck', () => {
  it('warns exactly once for an unregistered StateBloom element in the DOM (AC1)', () => {
    document.body.innerHTML = '<sb-todo-view></sb-todo-view>';
    const { defer, flush } = manualDefer();

    install({ warn, defer, prefix: 'sb' });
    // The warn is deferred — nothing is emitted synchronously on scan.
    expect(warns).toEqual([]);

    flush();
    // the stable code prefixes the message text.
    expect(warns).toEqual([`[SB101] ${unregisteredElementMessage('sb-todo-view')}`]);
    expect(warns[0]).toBe(
      '[SB101] <sb-todo-view> is in the DOM but no custom element is registered for it — ' +
        'did you forget to call its defineX()/pass a tag? Fix: call defineView({ tag: "sb-todo-view", ... }) ' +
        'or defineElement("sb-todo-view", Class), and import the module that does. See: ' +
        'https://docs.statebloom.dev/diagnostics/#unregistered-custom-element.'
    );
  });

  // The diagnostic carries a stable doc anchor, so a coding agent reading this warning in a console
  // has a next step beyond "something is wrong". The substring check sits with this diagnostic's own
  // coverage, so an edit that drops the anchor fails here too.
  it('names a public docs-site anchor pointing at its documentation', () => {
    expect(unregisteredElementMessage('sb-todo-view')).toContain(
      'https://docs.statebloom.dev/diagnostics/#'
    );
  });

  it('warns only once even with many instances of the same tag (AC1)', () => {
    document.body.innerHTML = '<sb-many></sb-many><sb-many></sb-many><sb-many></sb-many>';
    const { defer, flush } = manualDefer();

    install({ warn, defer, prefix: 'sb' });
    flush();

    expect(warns).toEqual([`[SB101] ${unregisteredElementMessage('sb-many')}`]);
  });

  it('stays silent for a registered element (AC6)', () => {
    customElements.define('sb-known', class extends HTMLElement {});
    document.body.innerHTML = '<sb-known></sb-known>';
    const { defer, flush } = manualDefer();

    install({ warn, defer, prefix: 'sb' });
    flush();

    expect(warns).toEqual([]);
  });

  it('ignores elements outside the configured prefix', () => {
    document.body.innerHTML = '<div></div><some-widget></some-widget><span></span>';
    const { defer, flush } = manualDefer();

    install({ warn, defer, prefix: 'sb' });
    flush();

    expect(warns).toEqual([]);
  });

  it('honors a reconfigured prefix via getTagPrefix(), not a hardcoded literal (AC2)', () => {
    setTagPrefix('acme');
    document.body.innerHTML = '<acme-widget></acme-widget><sb-thing></sb-thing>';
    const { defer, flush } = manualDefer();

    // No `prefix` option, so the installer reads getTagPrefix() at call time.
    install({ warn, defer });
    flush();

    // Only the acme-prefixed tag warns; the sb- tag does not match the reconfigured prefix.
    expect(warns).toEqual([`[SB101] ${unregisteredElementMessage('acme-widget')}`]);
  });

  it('does NOT warn when the element is registered during the deferral window (boot race, AC4)', async () => {
    document.body.innerHTML = '<sb-race></sb-race>';
    const { defer, flush } = manualDefer();

    install({ warn, defer, prefix: 'sb' });
    // Registration lands after the element is in the DOM but before the deferred re-check runs:
    // the bootstrap ordering race. The check must not warn.
    customElements.define('sb-race', class extends HTMLElement {});
    await tick(); // let whenDefined().then resolve

    flush();
    expect(warns).toEqual([]);
  });

  it('does not double- or cross-warn across two roots for the same tag (AC5)', () => {
    const r1 = document.createElement('div');
    r1.innerHTML = '<sb-multi></sb-multi>';
    const r2 = document.createElement('div');
    r2.innerHTML = '<sb-multi></sb-multi>';
    document.body.append(r1, r2);
    const { defer, flush } = manualDefer();

    install({ root: r1, warn, defer, prefix: 'sb' });
    install({ root: r2, warn, defer, prefix: 'sb' });
    flush();

    expect(warns).toEqual([`[SB101] ${unregisteredElementMessage('sb-multi')}`]);
  });

  it('is idempotent per root — a repeat install over the same root no-ops (AC5)', () => {
    document.body.innerHTML = '<sb-dup></sb-dup>';
    const { defer, flush } = manualDefer();

    install({ root: document, warn, defer, prefix: 'sb' });
    install({ root: document, warn, defer, prefix: 'sb' });
    flush();

    expect(warns).toEqual([`[SB101] ${unregisteredElementMessage('sb-dup')}`]);
  });

  it('warns for an unregistered element added to the DOM after install (MutationObserver)', async () => {
    const { defer, flush } = manualDefer();
    install({ root: document, warn, defer, prefix: 'sb' });

    const el = document.createElement('sb-late');
    document.body.append(el);
    await tick(); // let the MutationObserver callback schedule the check

    flush();
    expect(warns).toEqual([`[SB101] ${unregisteredElementMessage('sb-late')}`]);
  });
});

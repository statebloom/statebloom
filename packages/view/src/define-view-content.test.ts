// defineView declarative light-DOM content projection.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { containedErrors } from './contained-errors.test.support.js';
import { cleanup, freshTag as statebloomFreshTag, mountElement } from '@statebloom/testing';
import { html, nothing } from 'lit-html';
import { defineView, type Renderable } from './define-view.js';
import {
  applyDefineViewHotUpdate,
  installDefineViewHotReload,
  uninstallDefineViewHotReload,
} from './define-view-hmr.js';
import { signal } from './signals.js';

const freshTag = (): `${string}-${string}` => statebloomFreshTag('sb-test-view');

// Fixtures connect through `mountElement(el, { parent: document.body })` so `cleanup()` removes
// them — see define-view.test.ts's header for why.
afterEach(cleanup);

// Declarative content projection. `inputs.content` is a fixed, non-signal field every
// `state()`/`template()` receives: a one-time capture-and-relocate of the element's light-DOM
// children at its first real connect (see the comments on `InputAccessors.content` in
// define-view-types.ts and on `DefinedView`'s `connectedCallback` capture block in
// define-view-element.ts). No `<slot>` (ADR-0010); nodes are moved, not cloned, so listeners, ARIA,
// ids and upgraded custom-element identity survive.
describe('defineView — declarative content projection', () => {
  it('renders declaratively-authored child content with no property assignment (AC2)', () => {
    const tag = freshTag();
    defineView({
      tag,
      state: () => ({}),
      template: (_s, { content }) => html`<div class="host">${content}</div>`,
    });
    const el = document.createElement(tag);
    const child = document.createElement('span');
    child.className = 'c';
    child.textContent = 'hi';
    el.append(child); // declaratively "authored" content — no `.content =` property write anywhere
    mountElement(el, { parent: document.body }); // connect
    expect(el.querySelector('.host .c')?.textContent).toBe('hi');
  });

  it('preserves parser-created / pre-upgrade children present before the class registers (AC3)', () => {
    // The "parser-created children" case (AC3): an unknown element (tag not yet defined, which is
    // what the HTML parser produces for a custom tag before its class registers, and what
    // `document.createElement(tag)` produces here) can already have children when `defineView`
    // registers the tag and the platform upgrades it in place. The upgrade-after-connect
    // path below (register while an already-connected, still-undefined element has children) is the
    // "pre-upgrade content" scenario AC3 names.
    //
    // The whole-fragment-`innerHTML`-parse-then-connect case is covered by
    // `scripts/check-native-upgrade-conformance.mjs`, whose fixture is real parser-produced markup in
    // a real `<body>`, not `document.createElement` + programmatic `.append`. That suite is the proof
    // for native parser/upgrade timing; this test (and the reconnect/HMR/focus tests below it) are
    // the fast proof for the DOM-graph mechanics (capture identity, one-time-snapshot semantics,
    // reconnect behaviour).
    const tag = freshTag();
    const el = document.createElement(tag); // unknown element: tag isn't registered yet
    const child = document.createElement('span');
    child.className = 'c';
    child.textContent = 'hi';
    el.append(child);
    mountElement(el, { parent: document.body }); // connects while still undefined — no connectedCallback exists yet

    defineView({
      tag,
      state: () => ({}),
      template: (_s, { content }) => html`<div class="host">${content}</div>`,
    }); // registration upgrades the live (already-connected) element in place

    const upgraded = document.body.querySelector(tag)!; // the upgrade may not reuse the JS reference
    expect(upgraded.querySelector('.host .c')?.textContent).toBe('hi');
  });

  it('renders empty content as nothing when there is no original content (AC6 — empty content)', () => {
    const tag = freshTag();
    defineView({
      tag,
      state: () => ({}),
      template: (_s, { content }) => html`<div class="host">${content}</div>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body }); // no children at all
    const host = el.querySelector('.host');
    // lit-html's own child-part marker (a comment node) legitimately occupies `.host` even when the
    // committed value renders "nothing" — assert on the observable-content surface (no elements, no
    // text), not raw `childNodes.length`, which would also count that internal marker.
    expect(host?.children.length).toBe(0);
    expect(host?.textContent).toBe('');
  });

  it('does not observe a child mutation after connect — a one-time snapshot, not reactive (AC4)', () => {
    const tag = freshTag();
    defineView({
      tag,
      state: () => ({}),
      template: (_s, { content }) => html`<div class="host">${content}</div>`,
    });
    const el = document.createElement(tag);
    const initial = document.createElement('span');
    initial.className = 'orig';
    initial.textContent = 'a';
    el.append(initial);
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.host .orig')?.textContent).toBe('a');

    const later = document.createElement('em');
    later.className = 'late';
    later.textContent = 'b';
    el.append(later); // el.appendChild(...) after connect, deliberately not captured
    // The late node is real DOM (it was inserted), but it landed outside the templated `.host`
    // wrapper, so `inputs.content` never picked it up.
    expect(el.querySelector('.host .late')).toBeNull();
    expect(el.querySelector('.late')).toBe(later);
  });

  // the reconnect case holds with content captured as a node array.
  it('keeps the projected content across a disconnect/reconnect without re-capturing or duplicating it (AC4 — reconnect)', () => {
    const tag = freshTag();
    defineView({
      tag,
      state: () => ({}),
      template: (_s, { content }) => html`<div class="host">${content}</div>`,
    });
    const el = document.createElement(tag);
    const child = document.createElement('span');
    child.className = 'c';
    child.textContent = 'hi';
    el.append(child);
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.host .c')?.textContent).toBe('hi');

    el.remove(); // disconnect
    // Reconnect the same el @statebloom/testing already tracks (mountElement() above); the whole
    // subtree, content included, moves together. A second mountElement() call here would
    // double-track this one fixture, so this stays a plain append.
    document.body.append(el);
    expect(el.querySelector('.host .c')?.textContent).toBe('hi');
    expect(el.querySelectorAll('.c').length).toBe(1); // not duplicated by a re-capture attempt
  });

  it('preserves an interactive descendant as the SAME node — listener, aria-label, and focusability all survive relocation (AC6)', () => {
    // Scope: this focuses the projected node after capture/relocation completes, proving it stayed
    // the same focusable element. It does not cover the node holding focus during the capture move
    // itself.
    // `scripts/check-native-upgrade-conformance.mjs` covers that case in a real browser, which blurs
    // a captured element the instant the fragment move disconnects it; `connectedCallback` therefore
    // saves and restores focus around the capture (see the capture block in define-view-element.ts).
    const tag = freshTag();
    defineView({
      tag,
      state: () => ({}),
      template: (_s, { content }) => html`<div class="host">${content}</div>`,
    });
    const el = document.createElement(tag);
    const button = document.createElement('button');
    button.textContent = 'Edit';
    button.setAttribute('aria-label', 'Edit item');
    let clicks = 0;
    button.addEventListener('click', () => {
      clicks += 1;
    });
    el.append(button);
    mountElement(el, { parent: document.body });

    const projected = el.querySelector('.host button');
    expect(projected).toBe(button); // literal identity: moved, not cloned
    expect(projected?.getAttribute('aria-label')).toBe('Edit item'); // accessible name intact
    (projected as HTMLElement).focus();
    expect(document.activeElement).toBe(projected); // still focusable
    (projected as HTMLElement).click();
    expect(clicks).toBe(1); // the original listener still fires
  });

  it('composes inputs.content with a rich Renderable property in the same template (AC5)', () => {
    const tag = freshTag();
    defineView({
      tag,
      properties: { footer: html`<i class="footer">f</i>` as Renderable },
      state: () => ({}),
      template: (_s, { content, footer }) =>
        html`<div class="host">${content}</div>
          <div class="ft">${footer()}</div>`,
    });
    const el = document.createElement(tag);
    const child = document.createElement('span');
    child.className = 'c';
    child.textContent = 'hi';
    el.append(child);
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.host .c')?.textContent).toBe('hi');
    expect(el.querySelector('.ft .footer')?.textContent).toBe('f');
  });

  // the HMR case holds with content captured as a node array.
  it('an HMR swap re-renders using the SAME already-captured content, without re-capturing (AC4 — HMR)', () => {
    installDefineViewHotReload();
    try {
      const tag = freshTag();
      const makeOpts = (gen: string) => ({
        tag,
        state: () => ({}),
        template: (_s: unknown, { content }: { content: Renderable }) =>
          html`<div class="host" data-gen=${gen}>${content}</div>`,
      });
      defineView(makeOpts('gen1'));
      const el = document.createElement(tag);
      const child = document.createElement('span');
      child.className = 'c';
      child.textContent = 'hi';
      el.append(child);
      mountElement(el, { parent: document.body });
      expect(el.querySelector('.host .c')?.textContent).toBe('hi');

      expect(applyDefineViewHotUpdate(tag, makeOpts('gen2')).kind).toBe('swapped');
      expect(el.querySelector('.host')?.getAttribute('data-gen')).toBe('gen2');
      // Still projected after the swap: `rederive()` reads the same captured field, it does not
      // re-run the connect-time capture block (which would find nothing left in the light DOM to
      // move, since the first render already relocated it into the rendered template).
      expect(el.querySelector('.host .c')?.textContent).toBe('hi');
    } finally {
      uninstallDefineViewHotReload();
    }
  });

  // The template may render `${content}` conditionally. A one-shot `DocumentFragment` would be
  // emptied by its first commit and never refilled once lit removed the nodes, so collapse + expand
  // (or a switch between two wrappers) would re-insert nothing. The captured nodes must come back.
  it('keeps the projected nodes when the template stops rendering content and renders it again', () => {
    const tag = freshTag();
    defineView({
      tag,
      props: { open: true },
      state: () => ({}),
      template: (_s, { open, content }) =>
        html`<button>Toggle</button>${open() ? html`<div class="body">${content}</div>` : nothing}`,
    });
    const panel = document.createElement(tag) as HTMLElement & { open: boolean };
    const input = document.createElement('input');
    panel.append(input);
    mountElement(panel, { parent: document.body });
    input.value = 'text the user typed';
    expect(panel.querySelector('.body input')).toBe(input);

    panel.open = false;
    expect(panel.querySelector('input')).toBeNull();
    panel.open = true;

    expect(panel.querySelector('.body input')).toBe(input); // node identity
    expect(panel.querySelector<HTMLInputElement>('.body input')?.value).toBe('text the user typed'); //
  });

  it('keeps the projected nodes when the template switches between two wrappers', () => {
    const tag = freshTag();
    defineView({
      tag,
      props: { compact: false },
      state: () => ({}),
      template: (_s, { compact, content }) =>
        compact()
          ? html`<div class="compact">${content}</div>`
          : html`<section class="roomy">${content}</section>`,
    });
    const el = document.createElement(tag) as HTMLElement & { compact: boolean };
    const child = document.createElement('p');
    child.textContent = 'consumer content';
    el.append(child);
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.roomy p')).toBe(child);

    el.compact = true;
    expect(el.querySelector('.compact p')).toBe(child); //
    el.compact = false;
    expect(el.querySelector('.roomy p')).toBe(child); //
  });

  // The capture takes a focused child out of the document, which moves the focus to `body`.
  describe('a child that has the focus when the view is defined', () => {
    /** A `<tag>` with a focused input as its content, not yet defined. */
    function mountFocused(tag: string): { readonly el: HTMLElement; readonly input: HTMLElement } {
      const el = document.createElement(tag);
      const input = document.createElement('input');
      el.append(input);
      mountElement(el, { parent: document.body });
      input.focus();
      expect(document.activeElement).toBe(input);
      return { el, input };
    }

    /** Define `tag` with a scheduler that queues its commits here. */
    function defineScheduled(tag: `${string}-${string}`): Array<() => void> {
      const flushes: Array<() => void> = [];
      defineView({
        tag,
        schedule: (flush) => flushes.push(flush),
        state: () => ({}),
        template: (_s, { content }) => html`<section>${content}</section>`,
      });
      return flushes;
    }

    it('keeps it over the synchronous first commit, and its listener can write what the view reads', () => {
      const tag = freshTag();
      const { el, input } = mountFocused(tag);
      const focused = signal(false);
      defineView({
        tag,
        state: () => ({}),
        template: (_s, { content }) =>
          html`<section data-focused=${focused()} @focusin=${() => focused.set(true)}>
            ${content}
          </section>`,
      });
      expect(document.activeElement).toBe(input);
      expect(el.querySelector('section')!.dataset['focused']).toBe('true');
    });

    it('gets it back at a deferred first commit, and only at that one (#752)', () => {
      const tag = freshTag();
      const { el, input } = mountFocused(tag);
      const flushes = defineScheduled(tag);
      expect(document.activeElement).toBe(document.body);
      flushes.shift()!();
      expect(document.activeElement).toBe(input);

      input.blur();
      (el as HTMLElement & { requestUpdate(): void }).requestUpdate();
      flushes.shift()!();
      expect(document.activeElement).toBe(document.body);
    });

    it('does not take the focus from what the user focused meanwhile', () => {
      const tag = freshTag();
      mountFocused(tag);
      const other = document.createElement('button');
      mountElement(other, { parent: document.body });
      const flushes = defineScheduled(tag);
      other.focus();
      flushes.shift()!();
      expect(document.activeElement).toBe(other);
    });

    it('does not get it back once the view was removed before its first commit', () => {
      const tag = freshTag();
      const { el, input } = mountFocused(tag);
      const flushes = defineScheduled(tag);
      el.remove();
      document.body.append(el);
      flushes.shift()!();
      expect(el.contains(input)).toBe(true);
      expect(document.activeElement).toBe(document.body);
    });

    it('gets it back at the first commit that works, after a first render that threw', async () => {
      const tag = freshTag();
      const { input } = mountFocused(tag);
      const broken = signal(true);
      const errors = containedErrors(() =>
        defineView({
          tag,
          state: () => ({}),
          template: (_s, { content }) => {
            if (broken()) throw new Error('not yet');
            return html`<section>${content}</section>`;
          },
        })
      );
      expect(errors).toMatchObject([{ message: 'not yet' }]);
      expect(document.activeElement).toBe(document.body);
      broken.set(false);
      await Promise.resolve();
      expect(document.activeElement).toBe(input);
    });
  });

  it('leaves the children and the focus in place when state() throws, and projects them on a retry (#749)', () => {
    const tag = freshTag();
    const el = document.createElement(tag);
    el.innerHTML = 'Text <button>Go</button><p>Server-rendered</p>';
    const nodes = [...el.childNodes];
    mountElement(el, { parent: document.body });
    const button = el.querySelector('button')!;
    button.focus();
    let fail = true;
    const errors = containedErrors(() =>
      defineView({
        tag,
        state: (inputs) => {
          const { content } = inputs;
          if (fail) throw new Error('storage is blocked');
          return { content };
        },
        template: ({ content }) => html`<section>${content}</section>`,
      })
    );
    expect(errors).toMatchObject([{ message: 'storage is blocked' }]);
    expect([...el.childNodes]).toEqual(nodes);
    expect(document.activeElement).toBe(button);

    fail = false;
    el.remove();
    document.body.append(el);
    const section = el.querySelector('section')!;
    expect(el.querySelectorAll('section, button, p')).toHaveLength(3);
    expect(nodes.every((node) => node.parentNode === section)).toBe(true);
  });

  // A definition registered before the parser reaches the element (a classic/async script in
  // <head>, a cached bundle): the parser fires `connectedCallback` at the start tag, before any child
  // exists, and appends the children afterwards. A test cannot pause the parser, so this
  // simulates that order: `readyState === 'loading'`, the element connected as the
  // last node in the document, its children appended after connect, then a following node (the
  // parser moving past the end tag).
  describe('an element connected while the parser is still building it', () => {
    function defineCard(): string {
      const tag = freshTag();
      defineView({
        tag,
        state: () => ({}),
        template: (_s, { content }) => html`<section class="card">${content}</section>`,
      });
      return tag;
    }

    function simulateLoading(): void {
      vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    }

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('projects the children the parser appends after connect', async () => {
      const tag = defineCard();
      simulateLoading();
      const container = document.createElement('div');
      mountElement(container, { parent: document.body });
      const el = document.createElement(tag);
      container.append(el); // the start tag: connected with no children yet
      const paragraph = document.createElement('p');
      const input = document.createElement('input');
      el.append(paragraph, input); // the parser appends the children
      container.append(document.createTextNode('\n')); // ...and moves past the end tag
      await Promise.resolve(); // MutationObserver delivery

      const section = el.querySelector('section.card');
      // (simulated parser order)
      expect(section?.contains(paragraph)).toBe(true);
      expect(section?.contains(input)).toBe(true);
      expect(el.querySelectorAll('section').length).toBe(1);
    });

    it('projects the children once DOMContentLoaded fires when nothing follows the element', async () => {
      const tag = defineCard();
      simulateLoading();
      const container = document.createElement('div');
      mountElement(container, { parent: document.body });
      const el = document.createElement(tag);
      container.append(el);
      const paragraph = document.createElement('p');
      el.append(paragraph);
      await Promise.resolve();
      expect(el.querySelector('section')).toBeNull(); // still being parsed: not rendered yet

      vi.restoreAllMocks(); // parsing finished
      document.dispatchEvent(new Event('DOMContentLoaded'));
      expect(el.querySelector('section.card')?.contains(paragraph)).toBe(true);
    });

    it('connects an element once when a parent that waited with it projects it (#721)', async () => {
      const outside = signal(0);
      let runs = 0;
      const innerTag = freshTag();
      defineView({
        tag: innerTag,
        props: { label: 'x' },
        state: () => ({}),
        template: (_s, { label }) => {
          runs += 1;
          return html`<i>${label()}${outside()}</i>`;
        },
      });
      const outer = document.createElement(defineCard());
      const inner = document.createElement(innerTag) as HTMLElement & { label: string };
      simulateLoading();
      const container = document.createElement('div');
      mountElement(container, { parent: document.body });
      container.append(outer); // both start tags, then the node after the outer end tag
      outer.append(inner);
      expect(runs).toBe(0);
      container.append(document.createElement('p'));
      await Promise.resolve();
      expect(outer.querySelector('section')?.contains(inner)).toBe(true);
      expect(runs).toBe(1);

      inner.label = 'y';
      expect(runs).toBe(2);
      expect(inner.textContent).toBe('y0');

      outer.remove();
      outside.set(1);
      expect(runs).toBe(2);
    });

    // A script-made root: the parser never appends to it, and what it inserts next is outside it.
    it('renders the last element of a shadow tree once a node follows its host (#858)', async () => {
      const tag = defineCard();
      simulateLoading();
      const container = document.createElement('div');
      mountElement(container, { parent: document.body });
      const host = document.createElement('div');
      container.append(host);
      const waiting = document.createElement(tag);
      host.attachShadow({ mode: 'open' }).append(waiting);
      expect(waiting.querySelector('section')).toBeNull(); // the parser may still be in the host
      container.append(document.createElement('p'));
      await Promise.resolve();
      expect(waiting.querySelector('section')).not.toBeNull();

      // A node already follows an ancestor of the host.
      const second = document.createElement(tag);
      waiting.remove();
      host.shadowRoot!.append(second);
      expect(second.querySelector('section')).not.toBeNull();
    });

    it('does not wait when the document has finished parsing', () => {
      const tag = defineCard();
      const el = document.createElement(tag);
      el.append(document.createElement('p'));
      mountElement(el, { parent: document.body });
      // the definition-after-parse path renders synchronously.
      expect(el.querySelector('section.card p')).not.toBeNull();
    });

    it('leaves no observer behind once parsing passes the element or it disconnects', async () => {
      const observe = vi.spyOn(MutationObserver.prototype, 'observe');
      const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
      // The development check of the children (SB313) observes the element, not the document.
      const waits = (): number => observe.mock.calls.filter(([node]) => node === document).length;
      const tag = defineCard();
      simulateLoading();
      const container = document.createElement('div');
      mountElement(container, { parent: document.body });

      const passed = document.createElement(tag);
      container.append(passed);
      container.append(document.createTextNode('\n'));
      await Promise.resolve();
      // parsing passed the element: its observer is gone.
      expect(waits()).toBe(1);
      expect(disconnect).toHaveBeenCalledTimes(1);
      expect(passed.querySelector('section.card')).not.toBeNull();

      const removed = document.createElement(tag);
      container.append(removed);
      removed.remove();
      // disconnected while waiting: its observer is gone, and it never rendered.
      expect(waits()).toBe(2);
      expect(disconnect).toHaveBeenCalledTimes(2);
      expect(removed.querySelector('section')).toBeNull();
    });
  });

  it('throws at definition time when a props key is "content" — reserved on inputs, not just this', () => {
    const tag = freshTag();
    expect(() =>
      defineView({
        tag,
        props: { content: '' },
        state: () => ({}),
        template: () => html`<i></i>`,
      })
    ).toThrow(/reserved input name/);
  });

  it('throws at definition time when a properties key is "content" — reserved on inputs, not just this', () => {
    const tag = freshTag();
    expect(() =>
      defineView({
        tag,
        properties: { content: null as Renderable },
        state: () => ({}),
        template: () => html`<i></i>`,
      })
    ).toThrow(/reserved input name/);
  });
});

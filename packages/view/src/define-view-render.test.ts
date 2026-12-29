// defineView rendering and controller hosting: the ReactiveControllerHost surface, the render
// scheduler, re-entrant requestUpdate, failed update settlement and the Renderable template root.
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import { cleanup, freshTag as statebloomFreshTag, mountElement } from '@statebloom/testing';
import { html, nothing } from 'lit-html';
import { Directive, directive } from 'lit-html/directive.js';
import { batch, computed, effect, signal } from './signals.js';
import { DefineViewFlushLoopError, defineView, type Renderable } from './define-view.js';
import {
  MountHost,
  type ReactiveController,
  type ReactiveControllerHost,
} from './reactive-controller.js';
import { RovingTabindexController } from './roving-tabindex-controller.js';
import { keyedRepeat } from './template-directives.js';
import { containedErrors } from './contained-errors.test.support.js';
import { surfaceReactionErrors } from './reaction-errors.test.support.js';

const freshTag = (): `${string}-${string}` => statebloomFreshTag('sb-test-view');

// Fixtures connect through `mountElement(el, { parent: document.body })` so `cleanup()` removes
// them — see define-view.test.ts's header for why.
afterEach(cleanup);

// A `defineView` element is a ReactiveControllerHost, so the same controllers the `mount*` graph
// uses (RovingTabindex, Anchor, Animation) attach directly, without ejecting to the element +
// mount* + options split.
describe('defineView — ReactiveControllerHost', () => {
  it('exposes the ReactiveControllerHost surface on the element', () => {
    const tag = freshTag();
    defineView({ tag, state: () => ({}), template: () => html`<i>x</i>` });
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    mountElement(el, { parent: document.body });
    expect(typeof el.addController).toBe('function');
    expect(typeof el.removeController).toBe('function');
    expect(typeof el.requestUpdate).toBe('function');
    expect(el.updateComplete).toBeInstanceOf(Promise);
  });

  it('hosts a RovingTabindexController and drives keyboard focus through it', () => {
    const tag = freshTag();
    defineView({
      tag,
      state: () => ({}),
      template: () => html`
        <div class="list">
          <div class="opt">A</div>
          <div class="opt">B</div>
          <div class="opt">C</div>
        </div>
      `,
    });
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    mountElement(el, { parent: document.body });
    const list = el.querySelector<HTMLElement>('.list')!;
    const opts = (): HTMLElement[] => Array.from(el.querySelectorAll<HTMLElement>('.opt'));

    // Attached after connect: addController fires hostConnected immediately, and the element has
    // already rendered its items into light DOM, so the controller's item accessors see real nodes.
    new RovingTabindexController(el, { container: () => list, items: opts });

    expect(list.getAttribute('role')).toBe('listbox');
    expect(opts().map((o) => o.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);

    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(opts().map((o) => o.getAttribute('tabindex'))).toEqual(['-1', '0', '-1']);
    expect(document.activeElement).toBe(opts()[1]);
  });

  // A floating-primitive factory (e.g. a combobox or tooltip) must be able to self-attach its own
  // controller(s) from inside its own state() factory, so the whole component, controller included,
  // stays behind the single `defineView({...})` call. No `new Controller(el, ...)` at the use-site,
  // unlike the external-attach test above.
  it('lets state() self-attach a controller with no external wiring at the use-site', () => {
    const tag = freshTag();
    defineView({
      tag,
      state: (_props, host) => {
        // The host is the element (ReactiveControllerHost & HTMLElement), so a primitive can query
        // its own light DOM directly, with no need for the caller to hand back a container/items pair.
        new RovingTabindexController(host, {
          container: () => host,
          items: () => Array.from(host.querySelectorAll<HTMLElement>('.opt')),
        });
        return {};
      },
      template: () => html`
        <div class="opt">A</div>
        <div class="opt">B</div>
        <div class="opt">C</div>
      `,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body }); // the only use-site call; the controller is already attached

    const opts = (): HTMLElement[] => Array.from(el.querySelectorAll<HTMLElement>('.opt'));
    expect(el.getAttribute('role')).toBe('listbox');
    expect(opts().map((o) => o.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);

    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(opts().map((o) => o.getAttribute('tabindex'))).toEqual(['-1', '0', '-1']);
    expect(document.activeElement).toBe(opts()[1]);
  });

  it('requestUpdate() forces a re-render even when no template-read signal changed', () => {
    const tag = freshTag();
    let external = 0; // deliberately not a signal: only requestUpdate can surface a new value
    defineView({
      tag,
      state: () => ({}),
      template: () => html`<span class="v">${external}</span>`,
    });
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.v')?.textContent).toBe('0');

    external = 5;
    el.requestUpdate();
    expect(el.querySelector('.v')?.textContent).toBe('5');
  });

  it('fires hostConnected on attach-while-connected and hostDisconnected on element disconnect', () => {
    const tag = freshTag();
    defineView({ tag, state: () => ({}), template: () => html`<i>x</i>` });
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    mountElement(el, { parent: document.body });
    const log: string[] = [];
    el.addController({
      hostConnected: () => log.push('connected'),
      hostDisconnected: () => log.push('disconnected'),
    });
    expect(log).toEqual(['connected']);

    el.remove();
    expect(log).toEqual(['connected', 'disconnected']);
  });

  it('releases a controller removed while connected', () => {
    const tag = freshTag();
    defineView({ tag, state: () => ({}), template: () => html`<i>x</i>` });
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    mountElement(el, { parent: document.body });
    const log: string[] = [];
    const controller = { hostDisconnected: () => log.push('released') };
    el.addController(controller);
    el.removeController(controller);
    expect(log).toEqual(['released']);
  });

  it('a controller added during element connect acquires and releases once', () => {
    const tag = freshTag();
    defineView({ tag, state: () => ({}), template: () => html`<i>x</i>` });
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    const log: string[] = [];
    el.addController({
      hostConnected: () =>
        el.addController({
          hostConnected: () => log.push('child:connected'),
          hostDisconnected: () => log.push('child:disconnected'),
        }),
    });
    mountElement(el, { parent: document.body });
    el.remove();
    expect(log).toEqual(['child:connected', 'child:disconnected']);
  });

  it('a self-removing controller does not starve its sibling on element connect', () => {
    const tag = freshTag();
    defineView({ tag, state: () => ({}), template: () => html`<i>x</i>` });
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    const log: string[] = [];
    const a: ReactiveController = {
      hostConnected: () => {
        log.push('A:connected');
        el.removeController(a);
      },
      hostDisconnected: () => log.push('A:disconnected'),
    };
    el.addController(a);
    el.addController({
      hostConnected: () => log.push('B:connected'),
      hostDisconnected: () => log.push('B:disconnected'),
    });
    mountElement(el, { parent: document.body });
    el.remove();
    expect(log).toEqual(['A:connected', 'A:disconnected', 'B:connected', 'B:disconnected']);
  });

  it('self-removal during hostUpdate/hostUpdated skips no surviving sibling', () => {
    const tag = freshTag();
    defineView({ tag, state: () => ({}), template: () => html`<i>x</i>` });
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    const log: string[] = [];
    const a: ReactiveController = {
      hostUpdate: () => {
        log.push('A:update');
        el.removeController(a);
      },
      hostUpdated: () => log.push('A:updated'),
    };
    el.addController(a);
    el.addController({
      hostUpdate: () => log.push('B:update'),
      hostUpdated: () => log.push('B:updated'),
    });
    mountElement(el, { parent: document.body });
    expect(log).toEqual(['A:update', 'B:update', 'B:updated']);
  });

  it('isolates a throwing controller so its siblings still connect + render', () => {
    const tag = freshTag();
    defineView({ tag, state: () => ({}), template: () => html`<i class="v">ok</i>` });
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    mountElement(el, { parent: document.body });
    const log: string[] = [];
    // Adding a throwing controller while connected must not stop a subsequently-added sibling from
    // acquiring; each addController fans only itself, so we assert the throw surfaces yet the sibling
    // still connects. (First-throw isolation across a batch is exercised in reactive-controller.test.)
    expect(() =>
      el.addController({
        hostConnected: () => {
          throw new Error('boom');
        },
      })
    ).toThrow('boom');
    el.addController({ hostConnected: () => log.push('sibling') });
    expect(log).toEqual(['sibling']);
    expect(el.querySelector('.v')?.textContent).toBe('ok');
  });

  it('resolves updateComplete true after a render and false once disconnected', async () => {
    const tag = freshTag();
    defineView({ tag, state: () => ({}), template: () => html`<i>x</i>` });
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    mountElement(el, { parent: document.body });
    el.requestUpdate();
    await expect(el.updateComplete).resolves.toBe(true);

    el.remove();
    await expect(el.updateComplete).resolves.toBe(false); // no dangling promise on disconnect
  });

  it('ignores requestUpdate after disconnect and settles updateComplete false', async () => {
    const tag = freshTag();
    let renders = 0;
    defineView({
      tag,
      state: () => ({}),
      template: () => {
        renders += 1;
        return html`<i>x</i>`;
      },
    });
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    mountElement(el, { parent: document.body });
    expect(renders).toBe(1);

    el.remove();
    el.requestUpdate();
    expect(renders).toBe(1); // never renders into a disconnected element
    await expect(el.updateComplete).resolves.toBe(false);
  });
});

// Parity with MountHost's injectable `UpdateScheduler`. Without a `schedule` option the render
// effect commits synchronously (asserted directly here, not just inferred from the suites above);
// with one, commits go through the injected scheduler and coalesce.
describe('defineView — render scheduler', () => {
  it('defaults to synchronous commits — no schedule option renders immediately on write', () => {
    const tag = freshTag();
    const count = signal(0);
    let renders = 0;
    defineView({
      tag,
      state: () => ({ count }),
      template: ({ count }) => {
        renders += 1;
        return html`<span class="v">${count()}</span>`;
      },
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(renders).toBe(1);
    expect(el.querySelector('.v')?.textContent).toBe('0');

    count.set(1);
    // No scheduler was injected to flush, so the commit must already be visible synchronously.
    expect(el.querySelector('.v')?.textContent).toBe('1');
    expect(renders).toBe(2);
  });

  it('coalesces rapid signal writes into a single deferred DOM commit when a scheduler is injected', () => {
    const tag = freshTag();
    const count = signal(0);
    const pendingFlushes: Array<() => void> = [];
    defineView({
      tag,
      schedule: (flush) => pendingFlushes.push(flush),
      state: () => ({ count }),
      template: ({ count }) => html`<span class="v">${count()}</span>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });

    // Even the initial mount render goes through the injected scheduler — nothing has committed yet.
    expect(pendingFlushes).toHaveLength(1);
    expect(el.querySelector('.v')).toBeNull();
    pendingFlushes.shift()!();
    expect(el.querySelector('.v')?.textContent).toBe('0');

    count.set(1);
    count.set(2);
    count.set(3);
    // Three rapid writes coalesce into exactly one pending flush, not three — the whole point of a
    // coalescing scheduler.
    expect(pendingFlushes).toHaveLength(1);
    expect(el.querySelector('.v')?.textContent).toBe('0'); // still deferred — no commit yet

    pendingFlushes.shift()!();
    expect(el.querySelector('.v')?.textContent).toBe('3'); // the single commit picks up the latest value
    expect(pendingFlushes).toHaveLength(0);
  });

  it('keyedRepeat row signal reads stay reactive under an injected async scheduler', async () => {
    const tag = freshTag();
    const rows = [
      { id: 'a', name: signal('A') },
      { id: 'b', name: signal('B') },
    ];
    defineView({
      tag,
      schedule: (flush) => queueMicrotask(flush),
      state: () => ({}),
      template: () =>
        html`<ul>
          ${keyedRepeat(
            rows,
            (r) => r.id,
            (r) => html`<li>${r.name()}</li>`
          )}
        </ul>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    await Promise.resolve();
    await Promise.resolve();
    expect(el.textContent?.replaceAll(/\s+/g, '')).toBe('AB');

    rows[0]!.name.set('A2');
    await Promise.resolve();
    await Promise.resolve();
    expect(el.textContent?.replaceAll(/\s+/g, '')).toBe('A2B');
  });

  it('a keyedRepeat item template that throws surfaces like a template() failure', async () => {
    const sw: ThrowSwitch = { armed: true };
    const tag = freshTag();
    defineView({
      tag,
      state: () => ({}),
      template: () =>
        html`<ul>
          ${keyedRepeat(
            [1],
            (n) => n,
            () => {
              if (sw.armed) throw new TypeError('row blew up');
              return html`<li>row</li>`;
            }
          )}
        </ul>`,
    });
    // First render: `mount` throws what the element contained, as for any throwing template().
    expect(() =>
      surfaceReactionErrors(() =>
        mountElement(document.createElement(tag), { parent: document.body })
      )
    ).toThrow('row blew up');

    // Re-render: contained, as a throwing template() is.
    sw.armed = false;
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    mountElement(el, { parent: document.body });
    expect(el.textContent).toContain('row');
    sw.armed = true;
    expect(containedErrors(() => el.requestUpdate())).toMatchObject([{ message: 'row blew up' }]);
    await expect(el.updateComplete).resolves.toBe(false);

    // Recovers on the next valid render.
    sw.armed = false;
    el.requestUpdate();
    expect(el.textContent).toContain('row');
  });

  it('resolves updateComplete only after the deferred flush actually commits', async () => {
    const tag = freshTag();
    const pendingFlushes: Array<() => void> = [];
    defineView({
      tag,
      schedule: (flush) => pendingFlushes.push(flush),
      state: () => ({}),
      template: () => html`<i>x</i>`,
    });
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    mountElement(el, { parent: document.body });
    pendingFlushes.shift()!(); // flush the initial mount render

    let resolved: boolean | undefined;
    el.requestUpdate();
    void el.updateComplete.then((value) => {
      resolved = value;
    });
    await Promise.resolve(); // drain a microtask turn
    expect(resolved).toBeUndefined(); // the commit is still pending — must not resolve early
    expect(pendingFlushes).toHaveLength(1);

    pendingFlushes.shift()!();
    await expect(el.updateComplete).resolves.toBe(true);
  });

  it('updateComplete resolves true after a DOM move or reconnect with no pending update', async () => {
    const tag = freshTag();
    defineView({ tag, state: () => ({}), template: () => html`<i>x</i>` });
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    mountElement(el, { parent: document.body });
    const other = document.createElement('div');
    document.body.append(other);
    other.append(el); // synchronous disconnect + reconnect
    await expect(el.updateComplete).resolves.toBe(true);

    el.remove();
    document.body.append(el);
    await expect(el.updateComplete).resolves.toBe(true);
  });

  it('an update outstanding at disconnect still settles false', async () => {
    const tag = freshTag();
    const pendingFlushes: Array<() => void> = [];
    defineView({
      tag,
      schedule: (flush) => pendingFlushes.push(flush),
      state: () => ({}),
      template: () => html`<i>x</i>`,
    });
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    mountElement(el, { parent: document.body });
    pendingFlushes.shift()!();
    el.requestUpdate();
    const open = el.updateComplete;
    el.remove();
    await expect(open).resolves.toBe(false);
    await expect(el.updateComplete).resolves.toBe(false);
  });
});

// A controller may call `host.requestUpdate()` from its own `hostUpdate`/`hostUpdated` hook (the
// shared `ReactiveControllerHost` contract MountHost supports via `pendingFlush` + a bounded drain).
// Under the default synchronous scheduler, `scheduleCommit` nests `commitRender` inside the render
// effect run, so both hooks execute there, and `requestUpdate`'s `renderTick.set` would be "an
// effect wrote to a signal it reads, during its own run" (`ReactiveCycleError`). The render effect
// therefore drains re-entrant requests in place, as MountHost does.
describe('defineView — re-entrant requestUpdate from a controller hook', () => {
  // A controller that, exactly once, derives new render-visible state and requests a follow-up render
  // from the named hook: the real-world shape of a controller measuring the freshly rendered DOM in
  // `hostUpdated`, then asking to re-render off that measurement. `phase` is deliberately not a
  // signal, so only `requestUpdate()` can surface its new value in the template.
  type Phase = { value: 'a' | 'b' };
  const measureThenRequestOnce = (
    phase: Phase,
    hook: 'hostUpdate' | 'hostUpdated'
  ): ReactiveController & { host: ReactiveControllerHost | null; requested: boolean } => {
    const controller = {
      host: null as ReactiveControllerHost | null,
      requested: false,
      [hook](): void {
        if (controller.requested) return;
        controller.requested = true;
        phase.value = 'b'; // derive new render-visible state
        controller.host?.requestUpdate(); // ask for one follow-up render off it
      },
    };
    return controller;
  };

  it('drains a hostUpdated requestUpdate in place under the sync scheduler (the confirmed repro)', () => {
    const tag = freshTag();
    const phase: Phase = { value: 'a' };
    let renders = 0;
    const controller = measureThenRequestOnce(phase, 'hostUpdated');
    defineView({
      tag,
      state: (_props, host) => {
        controller.host = host;
        host.addController(controller);
        return {};
      },
      template: () => {
        renders += 1;
        return html`<span class="v">${phase.value}</span>`;
      },
    });
    const el = document.createElement(tag);
    // Must not throw ReactiveCycleError, and must settle (not loop forever).
    expect(() => mountElement(el, { parent: document.body })).not.toThrow();
    // The follow-up render happened and the drain settled: exactly one re-render (a=1, b=2), DOM shows b.
    expect(renders).toBe(2);
    expect(el.querySelector('.v')?.textContent).toBe('b');
  });

  it('drains a hostUpdate requestUpdate in place under the sync scheduler', () => {
    const tag = freshTag();
    const phase: Phase = { value: 'a' };
    let renders = 0;
    const controller = measureThenRequestOnce(phase, 'hostUpdate');
    defineView({
      tag,
      state: (_props, host) => {
        controller.host = host;
        host.addController(controller);
        return {};
      },
      template: () => {
        renders += 1;
        return html`<span class="v">${phase.value}</span>`;
      },
    });
    const el = document.createElement(tag);
    expect(() => mountElement(el, { parent: document.body })).not.toThrow();
    expect(renders).toBe(2);
    expect(el.querySelector('.v')?.textContent).toBe('b');
  });

  it('behaves identically on MountHost and defineView for the same controller', () => {
    // MountHost side: the same measure-then-request-once controller, driving a plain render counter.
    const mhPhase: Phase = { value: 'a' };
    let mhRenders = 0;
    const mhController = measureThenRequestOnce(mhPhase, 'hostUpdated');
    const host = new MountHost(() => {
      mhRenders += 1;
    });
    mhController.host = host;
    host.addController(mhController);
    expect(() => host.connect()).not.toThrow();

    // defineView side: same controller shape, same hook.
    const tag = freshTag();
    const dvPhase: Phase = { value: 'a' };
    let dvRenders = 0;
    const dvController = measureThenRequestOnce(dvPhase, 'hostUpdated');
    defineView({
      tag,
      state: (_props, viewHost) => {
        dvController.host = viewHost;
        viewHost.addController(dvController);
        return {};
      },
      template: () => {
        dvRenders += 1;
        return html`<i>${dvPhase.value}</i>`;
      },
    });
    const el = document.createElement(tag);
    expect(() => mountElement(el, { parent: document.body })).not.toThrow();

    // Identical observable behavior: both settle, both render exactly twice (initial + one follow-up).
    expect(mhRenders).toBe(2);
    expect(dvRenders).toBe(2);
    expect(mhController.requested).toBe(true);
    expect(dvController.requested).toBe(true);
  });

  it('caps an unconditional re-entrant drain with DefineViewFlushLoopError (mirrors MountHost)', () => {
    const tag = freshTag();
    // A controller that always re-requests from hostUpdated: the pathological loop MountHost's own
    // guard catches (reactive-controller.test.ts "caps an unbounded re-entrant flush loop").
    const pingPong: ReactiveController & { host: ReactiveControllerHost | null } = {
      host: null,
      hostUpdated(): void {
        pingPong.host?.requestUpdate();
      },
    };
    defineView({
      tag,
      state: (_props, host) => {
        pingPong.host = host;
        host.addController(pingPong);
        return {};
      },
      template: () => html`<i>x</i>`,
    });
    const el = document.createElement(tag);
    // The bounded drain throws rather than hanging; the message names the offending controller type.
    expect(() => surfaceReactionErrors(() => mountElement(el, { parent: document.body }))).toThrow(
      DefineViewFlushLoopError
    );
  });

  it('names the offending controller and mirrors MountHost wording in the loop-guard error', () => {
    const tag = freshTag();
    class PingPongController implements ReactiveController {
      host: ReactiveControllerHost | null = null;
      hostUpdated(): void {
        this.host?.requestUpdate();
      }
    }
    const pingPong = new PingPongController();
    defineView({
      tag,
      state: (_props, host) => {
        pingPong.host = host;
        host.addController(pingPong);
        return {};
      },
      template: () => html`<i>x</i>`,
    });
    const el = document.createElement(tag);
    expect(() => surfaceReactionErrors(() => mountElement(el, { parent: document.body }))).toThrow(
      /^\[SB105\] defineView render flush did not settle after 100 re-entrant iterations.*PingPongController/s
    );
  });

  it('does not crash and schedules a follow-up render under an injected async scheduler', () => {
    const tag = freshTag();
    const pendingFlushes: Array<() => void> = [];
    const phase: Phase = { value: 'a' };
    let renders = 0;
    const controller = measureThenRequestOnce(phase, 'hostUpdated');
    defineView({
      tag,
      schedule: (flush) => pendingFlushes.push(flush),
      state: (_props, host) => {
        controller.host = host;
        host.addController(controller);
        return {};
      },
      template: () => {
        renders += 1;
        return html`<span class="v">${phase.value}</span>`;
      },
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });

    // Under async, hostUpdated runs later (in the scheduler callback), where flushing===false, so its
    // requestUpdate falls through to renderTick.set and schedules a normal follow-up, never crashing.
    expect(pendingFlushes).toHaveLength(1); // the initial mount commit
    expect(renders).toBe(1);

    expect(() => pendingFlushes.shift()!()).not.toThrow(); // runs commitRender → hostUpdated → follow-up
    expect(el.querySelector('.v')?.textContent).toBe('a'); // first commit shows the pre-request value
    expect(pendingFlushes).toHaveLength(1); // the follow-up render was scheduled, not looped in place
    expect(renders).toBe(2); // the follow-up recomputed the template with phase = 'b'

    pendingFlushes.shift()!(); // commit the follow-up
    expect(el.querySelector('.v')?.textContent).toBe('b');
    expect(pendingFlushes).toHaveLength(0); // settled — no further work scheduled
  });
});

// A minimal lit-html directive whose `render()` throws on demand, controlled through a shared switch
// object rather than by reassigning the directive's own argument. lit-html's default
// `Directive.update` re-invokes `render(...props)` on every commit regardless of argument identity
// (see `directive.js`'s `update(_part, props) { return this.render(...props); }`), so a mutated
// `armed` flag on the same object reference is picked up on the next `render(...)` call without a
// fresh directive instance. This reproduces `commitRender`'s `render(template, this)` call itself
// throwing (lit-html failing to commit/patch DOM), as distinct from `template()` throwing while
// building the `TemplateResult`, which happens earlier, inside the render effect body.
interface ThrowSwitch {
  armed: boolean;
}
class ThrowInCommitDirective extends Directive {
  render(sw: ThrowSwitch): unknown {
    if (sw.armed) throw new Error('template blew up building DOM');
    return nothing;
  }
}
const throwInCommit = directive(ThrowInCommitDirective);

// A throw from `commitRender()`'s `render(template, this)` or from its `fanOut(this.controllers,
// 'hostUpdated')` must still settle `updateComplete`. Otherwise `resolveUpdate` is never cleared,
// and (per `requestUpdate()`'s `this.resolveUpdate === undefined` guard) every subsequent
// `requestUpdate()` reuses the same never-settling promise, wedging `updateComplete` permanently. A
// failed commit settles `updateComplete` to `false` (defineView's "did not complete cleanly"
// convention, matching its disconnect path), and the element contains the error.
describe('defineView — failed update settlement', () => {
  it('a template that throws while committing DOM is contained and settles updateComplete false', async () => {
    const tag = freshTag();
    const sw: ThrowSwitch = { armed: false };
    defineView({
      tag,
      state: () => ({}),
      template: () => html`<i>${throwInCommit(sw)}</i>`,
    });
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    mountElement(el, { parent: document.body }); // initial mount commit succeeds: sw is not armed yet

    sw.armed = true;
    expect(containedErrors(() => el.requestUpdate())).toMatchObject([
      { message: 'template blew up building DOM' },
    ]);
    // If resolveUpdate were stranded this promise would never settle, so this assertion hangs or
    // times out on an implementation that does not settle it (AC1).
    await expect(el.updateComplete).resolves.toBe(false); // AC3: settles false, not true
  });

  it('a throwing hostUpdated controller is contained and settles updateComplete false', async () => {
    const tag = freshTag();
    let shouldThrow = false;
    defineView({
      tag,
      state: (_props, host) => {
        host.addController({
          hostUpdated: () => {
            if (shouldThrow) throw new Error('hostUpdated blew up');
          },
        });
        return {};
      },
      template: () => html`<i>x</i>`,
    });
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    mountElement(el, { parent: document.body });

    shouldThrow = true;
    expect(containedErrors(() => el.requestUpdate())).toMatchObject([
      { message: 'hostUpdated blew up' },
    ]);
    await expect(el.updateComplete).resolves.toBe(false);
  });

  it(
    'a template() that throws on a re-render settles updateComplete false',
    { timeout: 500 },
    async () => {
      const tag = freshTag();
      let fail = false;
      const tick = signal(0);
      defineView({
        tag,
        state: () => ({}),
        template: () => {
          tick();
          if (fail) throw new Error('template boom');
          return html`<i>ok</i>`;
        },
      });
      const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
      mountElement(el, { parent: document.body });

      // Synchronous requestUpdate(): the promise settles false.
      fail = true;
      expect(containedErrors(() => el.requestUpdate())).toMatchObject([
        { message: 'template boom' },
      ]);
      await expect(el.updateComplete).resolves.toBe(false);

      // Signal-driven re-render: updateComplete is not left pending.
      expect(containedErrors(() => tick.set(1))).toMatchObject([{ message: 'template boom' }]);
      await expect(el.updateComplete).resolves.toBe(false);
      fail = false;
      tick.set(2);
      el.requestUpdate();
      await expect(el.updateComplete).resolves.toBe(true);
    }
  );

  it(
    'a template() failure does not stick: a later successful render resolves a fresh promise true',
    { timeout: 500 },
    async () => {
      const tag = freshTag();
      let fail = false;
      defineView({
        tag,
        state: () => ({}),
        template: () => {
          if (fail) throw new Error('template boom');
          return html`<i>ok</i>`;
        },
      });
      const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
      mountElement(el, { parent: document.body });

      fail = true;
      expect(containedErrors(() => el.requestUpdate())).toMatchObject([
        { message: 'template boom' },
      ]);
      const failed = el.updateComplete;
      await expect(failed).resolves.toBe(false);

      fail = false;
      el.requestUpdate();
      const next = el.updateComplete;
      expect(next).not.toBe(failed);
      await expect(next).resolves.toBe(true);
    }
  );

  it('a throwing hostUpdate settles updateComplete false', { timeout: 500 }, async () => {
    const tag = freshTag();
    let shouldThrow = false;
    const tick = signal(0);
    defineView({
      tag,
      state: (_props, host) => {
        host.addController({
          hostUpdate: () => {
            tick();
            if (shouldThrow) throw new Error('hostUpdate boom');
          },
        });
        return {};
      },
      template: () => html`<i>x</i>`,
    });
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    mountElement(el, { parent: document.body });

    shouldThrow = true;
    expect(containedErrors(() => el.requestUpdate())).toMatchObject([
      { message: 'hostUpdate boom' },
    ]);
    await expect(el.updateComplete).resolves.toBe(false);

    // Signal-driven re-render: the element is not stuck.
    expect(containedErrors(() => tick.set(1))).toMatchObject([{ message: 'hostUpdate boom' }]);
    shouldThrow = false;
    el.requestUpdate();
    await expect(el.updateComplete).resolves.toBe(true);
  });

  it('settles updateComplete false on the tick an injected async scheduler runs a failing commit (AC6 — async scheduler)', async () => {
    const tag = freshTag();
    const pendingFlushes: Array<() => void> = [];
    const sw: ThrowSwitch = { armed: false };
    defineView({
      tag,
      schedule: (flush) => pendingFlushes.push(flush),
      state: () => ({}),
      template: () => html`<i>${throwInCommit(sw)}</i>`,
    });
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    mountElement(el, { parent: document.body });
    pendingFlushes.shift()!(); // flush + commit the initial mount (armed=false, succeeds)

    sw.armed = true;
    el.requestUpdate(); // opens a pending updateComplete; the failing commit is deferred
    expect(pendingFlushes).toHaveLength(1);

    let resolved: boolean | undefined;
    void el.updateComplete.then((v) => {
      resolved = v;
    });
    await Promise.resolve();
    expect(resolved).toBeUndefined(); // the deferred commit has not run yet: must not resolve early

    // Running the scheduler's captured callback is the moment the commit fails, and in the same
    // synchronous call updateComplete settles false.
    expect(containedErrors(() => pendingFlushes.shift()!())).toMatchObject([
      { message: 'template blew up building DOM' },
    ]);
    await expect(el.updateComplete).resolves.toBe(false);
  });

  it('recovers on the next valid update after a failed commit, under the default synchronous scheduler (AC5)', async () => {
    const tag = freshTag();
    const sw: ThrowSwitch = { armed: false };
    let renders = 0;
    defineView({
      tag,
      state: () => ({}),
      template: () => {
        renders += 1;
        return html`<i>${throwInCommit(sw)}</i>`;
      },
    });
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    mountElement(el, { parent: document.body });
    expect(renders).toBe(1);

    sw.armed = true;
    expect(containedErrors(() => el.requestUpdate())).toMatchObject([
      { message: 'template blew up building DOM' },
    ]);
    await expect(el.updateComplete).resolves.toBe(false);
    expect(renders).toBe(2);

    // A later successful write must not stay wedged by the earlier failure: commitScheduled and
    // resolveUpdate are both cleared by the failed attempt, and the render effect itself recovers
    // from a throw (signals.ts's `finally { reaction.state = CLEAN }`), so an ordinary follow-up
    // render commits and resolves updateComplete true, as for an element that never failed.
    sw.armed = false;
    el.requestUpdate();
    await expect(el.updateComplete).resolves.toBe(true);
    expect(renders).toBe(3);
    expect(el.querySelector('i')).not.toBeNull();
  });

  it('disconnecting before a scheduled (and would-be-failing) commit runs still settles updateComplete false, and the stale commit never attempts to render (AC6 — disconnect during failure, part 1)', async () => {
    const tag = freshTag();
    const pendingFlushes: Array<() => void> = [];
    const sw: ThrowSwitch = { armed: false };
    defineView({
      tag,
      schedule: (flush) => pendingFlushes.push(flush),
      state: () => ({}),
      template: () => html`<i>${throwInCommit(sw)}</i>`,
    });
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    mountElement(el, { parent: document.body });
    pendingFlushes.shift()!(); // flush + commit the initial mount (armed=false, succeeds)

    sw.armed = true; // the deferred commit below would throw if it ever rendered
    el.requestUpdate();
    expect(pendingFlushes).toHaveLength(1);

    el.remove(); // disconnect before the scheduled commit ever fires
    await expect(el.updateComplete).resolves.toBe(false);

    // The stale scheduled commit firing later (e.g. a queued rAF surviving teardown) must not crash,
    // double-resolve, or render into detached DOM: `commitRender`'s `!this.connected` guard bails
    // out (settling false again, a safe no-op on an already-undefined `resolveUpdate`) before
    // reaching `render(template, this)`, so the armed directive never runs (if it did, this call
    // would throw, like the failing-commit tests above).
    expect(() => pendingFlushes.shift()!()).not.toThrow();
  });

  it('a disconnect immediately following a failing commit does not crash or double-resolve updateComplete (AC6 — disconnect during failure, part 2)', async () => {
    const tag = freshTag();
    const sw: ThrowSwitch = { armed: false };
    defineView({
      tag,
      state: () => ({}),
      template: () => html`<i>${throwInCommit(sw)}</i>`,
    });
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    mountElement(el, { parent: document.body });

    sw.armed = true;
    expect(containedErrors(() => el.requestUpdate())).toMatchObject([
      { message: 'template blew up building DOM' },
    ]);
    // By this point the failed commit has already settled updateComplete false and cleared
    // resolveUpdate. disconnectedCallback's own settle-false path (`resolve?.(false)` on an
    // undefined resolveUpdate) must be a safe no-op, not a crash or a second resolution attempt.
    expect(() => el.remove()).not.toThrow();
    await expect(el.updateComplete).resolves.toBe(false);
  });

  it('every awaiter registered before a failing commit settles observes the same false value (AC6 — multiple awaiters)', async () => {
    const tag = freshTag();
    const pendingFlushes: Array<() => void> = [];
    const sw: ThrowSwitch = { armed: false };
    defineView({
      tag,
      schedule: (flush) => pendingFlushes.push(flush),
      state: () => ({}),
      template: () => html`<i>${throwInCommit(sw)}</i>`,
    });
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    mountElement(el, { parent: document.body });
    pendingFlushes.shift()!(); // flush + commit the initial mount (armed=false, succeeds)

    sw.armed = true;
    el.requestUpdate(); // opens a pending updateComplete; the failing commit is deferred
    expect(pendingFlushes).toHaveLength(1);

    // `get updateComplete()` returns the same promise instance while pending. Ordinary promise
    // semantics mean every reader before settlement observes the same eventual value; this proves it
    // rather than assuming it.
    const first = el.updateComplete;
    const second = el.updateComplete;
    expect(first).toBe(second);

    let firstResolved: boolean | undefined;
    let secondResolved: boolean | undefined;
    void first.then((v) => {
      firstResolved = v;
    });
    void second.then((v) => {
      secondResolved = v;
    });

    expect(containedErrors(() => pendingFlushes.shift()!())).toMatchObject([
      { message: 'template blew up building DOM' },
    ]);
    await expect(first).resolves.toBe(false);
    await expect(second).resolves.toBe(false);
    expect(firstResolved).toBe(false);
    expect(secondResolved).toBe(false);
  });
});

// A throw from the element's first render must not leave it blank. An effect whose first run throws
// is torn down, while `connectView` has already flagged the element connected; without recovery the
// element would stay blank and `updateComplete` would never settle. Like a later render, the first one
// recovers on the next write.
describe('defineView — a throwing first render recovers', () => {
  interface Task {
    readonly title: string;
  }
  type TaskCard = HTMLElement & {
    requestUpdate(): void;
    task: Task | null;
    updateComplete: Promise<boolean>;
  };

  function defineTaskCard(onTemplate: () => void = () => {}): string {
    const tag = freshTag();
    defineView({
      tag,
      properties: { task: null as Task | null },
      state: () => ({}),
      // The author forgot the null case; `task` is set right after the element is appended.
      template: (_state, { task }) => {
        onTemplate();
        return html`<h3>${(task() as Task).title}</h3>`;
      },
    });
    return tag;
  }

  function mountExpectingOneThrow(el: HTMLElement): void {
    onTestFinished(() => el.remove());
    const errors = containedErrors(() => document.body.append(el));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(TypeError);
  }

  it('renders once its input becomes valid', () => {
    const el = document.createElement(defineTaskCard()) as TaskCard;
    mountExpectingOneThrow(el);

    el.task = { title: 'Write the report' };

    expect(el.textContent).toBe('Write the report'); //
  });

  it('settles updateComplete after requestUpdate()', async () => {
    const el = document.createElement(defineTaskCard()) as TaskCard;
    mountExpectingOneThrow(el);
    el.task = { title: 'Write the report' };
    el.requestUpdate();
    let settled: boolean | undefined;
    void el.updateComplete.then((value) => {
      settled = value;
    });
    // The default scheduler commits synchronously, so the promise is already settled; two
    // microtask turns let the `.then` above observe it.
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(true); //
  });

  it('still fans hostConnected to its controllers after a throwing first render', () => {
    const tag = freshTag();
    const edges: string[] = [];
    defineView({
      tag,
      properties: { ready: false },
      state: (_inputs, host) => {
        host.addController({ hostConnected: () => edges.push('connected') });
        return {};
      },
      template: (_state, { ready }) => {
        if (!ready()) throw new TypeError('not ready');
        return html`<i>ok</i>`;
      },
    });
    const el = document.createElement(tag);
    mountExpectingOneThrow(el);
    expect(edges).toEqual(['connected']);
  });

  it('disposes the reaction when such an element is disconnected', () => {
    let templateRuns = 0;
    const el = document.createElement(
      defineTaskCard(() => {
        templateRuns += 1;
      })
    ) as TaskCard;
    mountExpectingOneThrow(el);
    expect(templateRuns).toBe(1);

    el.remove();
    el.task = { title: 'Write the report' };

    // no post-removal render: the reaction kept alive for recovery was disposed.
    expect(templateRuns).toBe(1);
    expect(el.textContent).toBe('');
  });
});

// The render effect reads `w` then `u`, and `w` reads `u` then a computed `t` that throws.
// Verifying `w` refreshes `u` first, so the render owes a run before `t` throws; it must show the new
// `u` once `t` recovers to its pre-error value.
describe('defineView — a render whose verification threw after a source changed', () => {
  it('shows the changed source once the failing computed recovers', () => {
    const a = signal(1);
    const b = signal(1);
    const u = computed(() => a() * 2);
    const t = computed(() => {
      if (b() === 2) throw new Error('boom');
      return 10;
    });
    const w = computed(() => {
      u();
      return t();
    });
    const tag = freshTag();
    defineView({
      tag,
      state: () => ({ u, w }),
      template: ({ u, w }) => html`<p>${w()}:${u()}</p>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(el.textContent).toBe('10:2');

    expect(
      containedErrors(() =>
        batch(() => {
          a.set(2);
          b.set(2);
        })
      )
    ).toMatchObject([{ message: 'boom' }]);
    b.set(1);

    expect(el.textContent).toBe('10:4'); //
  });
});

// (AC5, AC7) `template()` returns the full `Renderable` union, not only `TemplateResult`. The
// render path tracks "a template has been computed" with a `hasLatestTemplate` sentinel distinct
// from `latestTemplate`'s own value, so a template legitimately computing to `undefined` clears
// previously rendered DOM instead of leaving it stale. The other Renderable root shapes (`nothing`,
// a bare array/fragment of TemplateResults, a bare Node, a nested template) commit through the same
// `render()` path used for `inputs.content` and rich `properties`.
describe('defineView — Renderable template root', () => {
  it('clears previously-rendered DOM when template() conditionally returns undefined (AC7 "conditional empty root")', () => {
    const tag = freshTag();
    const show = signal(true);
    defineView({
      tag,
      state: () => ({ show }),
      template: ({ show }): Renderable => (show() ? html`<span class="v">hi</span>` : undefined),
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.v')?.textContent).toBe('hi');

    show.set(false);
    // The element must have no leftover rendered content, not the stale `<span class="v">hi</span>`
    // that a commit treating `undefined` as "nothing computed yet" (instead of "commit an empty
    // root") would leave behind. lit-html commits an `undefined` `ChildPart` value as its own
    // internal comment marker node (not a bare empty string), so assert on visible content
    // (`textContent`) rather than raw `innerHTML`.
    expect(el.querySelector('.v')).toBeNull();
    expect(el.textContent?.trim()).toBe('');

    show.set(true);
    expect(el.querySelector('.v')?.textContent).toBe('hi');
  });

  it("clears previously-rendered DOM when template() returns lit-html's `nothing`", () => {
    const tag = freshTag();
    const show = signal(true);
    defineView({
      tag,
      state: () => ({ show }),
      template: ({ show }) => (show() ? html`<span class="v">hi</span>` : nothing),
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.v')?.textContent).toBe('hi');

    show.set(false);
    expect(el.querySelector('.v')).toBeNull();
  });

  it('renders a bare array of TemplateResults as the template root (no enclosing html`` wrapper)', () => {
    const tag = freshTag();
    defineView({
      tag,
      state: () => ({}),
      template: (): Renderable => [
        html`<span class="a">one</span>`,
        html`<span class="b">two</span>`,
      ],
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.a')?.textContent).toBe('one');
    expect(el.querySelector('.b')?.textContent).toBe('two');
  });

  it('renders a bare Node as the template root', () => {
    const tag = freshTag();
    defineView({
      tag,
      state: () => ({}),
      template: (): Renderable => {
        const span = document.createElement('span');
        span.className = 'node-root';
        span.textContent = 'plain node';
        return span;
      },
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.node-root')?.textContent).toBe('plain node');
  });

  it('renders a bare string/primitive as the template root', () => {
    const tag = freshTag();
    defineView({
      tag,
      state: () => ({}),
      template: (): Renderable => 'plain text root',
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(el.textContent).toBe('plain text root');
  });

  it('renders a nested TemplateResult root (a template whose only value is another html`` template) and keeps @event batching inside it', () => {
    const tag = freshTag();
    const a = signal(0);
    const b = signal(0);
    let effectRuns = 0;
    effect(() => {
      a();
      b();
      effectRuns += 1;
    });
    effectRuns = 0;
    defineView({
      tag,
      state: () => ({}),
      template: (): Renderable =>
        html`<div class="outer">
          ${html`<button
            @click=${() => {
              a.set(1);
              b.set(1);
            }}
          >
            go
          </button>`}
        </div>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    el.querySelector('button')?.click();
    expect(effectRuns).toBe(1);
    expect(a()).toBe(1);
    expect(b()).toBe(1);
  });

  it('still accepts a plain TemplateResult root unchanged', () => {
    const tag = freshTag();
    const count = signal(0);
    defineView({
      tag,
      state: () => ({ count }),
      template: ({ count }) => html`<span class="v">${count()}</span>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.v')?.textContent).toBe('0');
    count.set(7);
    expect(el.querySelector('.v')?.textContent).toBe('7');
  });
});

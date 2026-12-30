// An `effect()` that `state()` created and nobody stops when the element goes (SB215).
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { freshTag } from '@statebloom/testing';
import { capture } from './diagnostics.js';
import { defineView, effect, html, signal, type DefineViewHost, type Dispose } from './index.js';
import { unowned } from './signals.js';

/** Outlives every element, like a shared store. */
const shared = signal(0);
let runs = 0;
const work = (): void => {
  shared();
  runs += 1;
};

let recording: ReturnType<typeof capture>;
beforeEach(() => {
  runs = 0;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  recording = capture();
});
afterEach(() => {
  recording.stop();
  vi.restoreAllMocks();
});

/** An element whose `state()` runs `setUp`. */
function show(setUp: (host: DefineViewHost) => void): HTMLElement {
  const View = defineView({
    tag: freshTag(),
    state: (_inputs, host) => setUp(host),
    template: () => html`<p>x</p>`,
  });
  const el = new View();
  document.body.append(el);
  onTestFinished(() => el.remove());
  return el;
}
/** Past the terminal teardown and the check after it. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

it('names the element whose effect runs on after its removal, once for its component', async () => {
  let stop: Dispose | undefined;
  const el = show(() => {
    stop = effect(work, { name: 'saveDraft' });
  });
  onTestFinished(() => stop!());
  await settle();
  expect(recording.events).toEqual([]);
  el.remove();
  await settle();
  shared.set(shared.peek() + 1);
  expect(runs).toBe(2); // it did outlive the element
  expect(recording.events).toMatchObject([{ code: 'SB215', nodeName: el.localName }]);
  expect(recording.events[0]!.message).toMatch(/saveDraft.*host\.addDisposer\(effect\(\.\.\.\)\)/);

  const again = el.cloneNode() as HTMLElement;
  document.body.append(again);
  again.remove();
  await settle();
  expect(recording.events).toHaveLength(1);
  stop!();
});

it.each<[string, (host: DefineViewHost) => void]>([
  ['passed to addDisposer()', (host) => host.addDisposer(effect(work))],
  [
    'registered later, by a controller',
    (host) => {
      const stop = effect(work);
      host.addController({ hostConnected: () => host.addDisposer(stop) });
    },
  ],
  [
    'started by a controller',
    (host) => {
      let stop: Dispose | undefined;
      host.addController({
        hostConnected: () => (stop = effect(work)),
        hostDisconnected: () => stop?.(),
      });
    },
  ],
  [
    'created inside unowned()',
    () => {
      onTestFinished(unowned(() => effect(work)));
    },
  ],
  ['that its author stopped', () => effect(work)()],
  [
    'owned by another effect',
    (host) => {
      host.addDisposer(
        effect(() => {
          effect(work);
        })
      );
    },
  ],
])('says nothing about an effect %s', async (_name, setUp) => {
  show(setUp).remove();
  await settle();
  expect(runs).toBeGreaterThan(0);
  expect(recording.events).toEqual([]);
});

it('says nothing when the element is moved', async () => {
  let stop: Dispose | undefined;
  const el = show(() => {
    stop = effect(work);
  });
  onTestFinished(() => stop!());
  const section = document.createElement('section');
  document.body.append(section);
  onTestFinished(() => section.remove());
  section.append(el);
  await settle();
  expect(recording.events).toEqual([]);
  stop!();
});

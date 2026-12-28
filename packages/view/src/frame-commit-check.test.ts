// SB214: which renders between two frames are reported, and which are the user's own.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { defineView } from './define-view.js';
import { capture } from './diagnostics.js';
import { RENDERS_PER_FRAME_LIMIT } from './frame-commit-check.js';
import { createFrameWriter } from './frame-writer.js';
import { html } from './index.js';
import { signal, type Signal } from './signals.js';

/** A frame of its own, so that renders of the test before are not counted. */
const nextFrame = (): Promise<number> => new Promise((resolve) => requestAnimationFrame(resolve));

let channel: ReturnType<typeof capture>;

beforeEach(async () => {
  await nextFrame();
  channel = capture();
});

afterEach(() => {
  channel.stop();
  document.body.replaceChildren();
});

let views = 0;

/** A mounted view of a tag of its own, since a tag is reported once, and the signal it shows. */
function mountView(): { count: Signal<number>; element: HTMLElement; tag: string } {
  const count = signal(0);
  const tag = `sb-frame-check-${++views}` as const;
  const View = defineView({ tag, state: () => undefined, template: () => html`<p>${count()}</p>` });
  const element = new View();
  document.body.append(element);
  return { count, element, tag };
}

const write = (count: Signal<number>, times: number): void => {
  for (let i = 0; i < times; i++) count.set(count.peek() + 1);
};

const reports = (): string[] =>
  channel.events.filter((event) => event.code === 'SB214').map((event) => event.nodeName ?? '');

describe('SB214, renders between two frames', () => {
  it('names a view that renders past the limit, once', async () => {
    const { count, tag } = mountView();

    write(count, RENDERS_PER_FRAME_LIMIT + 5);
    await nextFrame();
    write(count, RENDERS_PER_FRAME_LIMIT + 5);

    expect(reports()).toEqual([tag]);
  });

  it('counts the renders of one frame only', async () => {
    const { count } = mountView();
    await nextFrame();

    for (let frame = 0; frame < 3; frame++) {
      write(count, RENDERS_PER_FRAME_LIMIT - 1);
      await nextFrame();
    }

    expect(reports()).toEqual([]);
  });

  it('is quiet for writes of a drag and of typing', () => {
    const { count, element } = mountView();
    element.addEventListener('pointermove', () => write(count, 100));
    element.addEventListener('input', () => write(count, 100));

    element.dispatchEvent(new PointerEvent('pointermove'));
    element.dispatchEvent(new InputEvent('input'));
    element.dispatchEvent(new Event('input'));

    expect(reports()).toEqual([]);
  });

  it('names a view that a message writes to', () => {
    const { count, tag } = mountView();
    const source = new EventTarget();
    source.addEventListener('message', () => write(count, 100));

    source.dispatchEvent(new MessageEvent('message'));

    expect(reports()).toEqual([tag]);
  });

  it('is quiet for the same writes through a frame writer', async () => {
    const { count } = mountView();
    const frames = createFrameWriter();

    for (let i = 1; i <= 100; i++) frames.set(count, i);
    await nextFrame();

    expect(reports()).toEqual([]);
  });
});

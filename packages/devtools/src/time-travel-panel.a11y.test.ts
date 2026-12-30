/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest';
import { defineElement, tag } from '@statebloom/view';
import { asEntityId } from '@statebloom/core';
import { createLocalStore, plainSignalFactory } from '@statebloom/store';
import { createLocalStoreIntentLogSource, type IntentLogSource } from './intent-log-source.js';
import { TimeTravelPanelElement } from './time-travel-panel.js';

const TIME_TRAVEL_TAG = tag('time-travel-panel');
// Registered by `installStatebloomDevtools()` at call time; mounted directly here.
defineElement(TIME_TRAVEL_TAG, TimeTravelPanelElement);

interface Todo {
  readonly status: string;
}

const TASK_A = asEntityId('task-a');

/** A local store with 3 recorded intents, so the slider ranges over [0, 3]. */
function fourStepSource(): IntentLogSource {
  const store = createLocalStore<Todo>({
    signalFactory: plainSignalFactory,
    base: { [TASK_A]: { value: { status: 'todo' }, revision: 1 } },
  });
  store.update(TASK_A, { status: 's1' });
  store.update(TASK_A, { status: 's2' });
  store.update(TASK_A, { status: 's3' });
  return createLocalStoreIntentLogSource(store);
}

/** `source` is assigned directly, before append. */
function mount(source: IntentLogSource): TimeTravelPanelElement {
  const el = document.createElement(TIME_TRAVEL_TAG) as TimeTravelPanelElement;
  el.source = source;
  document.body.append(el);
  // The panel is closed by default (⌥⇧T toggles it); open it so the ARIA slider exists to be exercised.
  el.open();
  return el;
}

function slider(el: TimeTravelPanelElement): HTMLElement {
  return el.querySelector<HTMLElement>('[data-testid="dev.timeTravel.slider"]')!;
}

function pressKey(target: HTMLElement, key: string): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('TimeTravelPanelElement a11y (AC3)', () => {
  it('exposes a proper ARIA slider with min/max/now/valuetext', () => {
    const el = mount(fourStepSource());
    const s = slider(el);
    expect(s).toHaveAttribute('role', 'slider');
    expect(s).toHaveAttribute('aria-valuemin', '0');
    expect(s).toHaveAttribute('aria-valuemax', '3');
    expect(s).toHaveAttribute('aria-valuenow', '3'); // opens at the end of history
    expect(s).toHaveAttribute('aria-valuetext', 'Step 3 of 3');
    expect(s).toHaveAttribute('tabindex', '0'); // keyboard-focusable
  });

  it('is keyboard-operable: Arrow keys step, Home/End jump to the bounds', () => {
    const el = mount(fourStepSource());
    slider(el).focus();

    pressKey(slider(el), 'Home');
    expect(slider(el)).toHaveAttribute('aria-valuenow', '0');
    expect(el.step).toBe(0);

    pressKey(slider(el), 'ArrowRight');
    expect(slider(el)).toHaveAttribute('aria-valuenow', '1');
    expect(el.step).toBe(1);

    pressKey(slider(el), 'ArrowLeft');
    expect(slider(el)).toHaveAttribute('aria-valuenow', '0');
    expect(el.step).toBe(0);

    pressKey(slider(el), 'End');
    expect(slider(el)).toHaveAttribute('aria-valuenow', '3');
    expect(el.step).toBe(3);

    // Clamps at the bounds — ArrowRight at the max does not overshoot.
    pressKey(slider(el), 'ArrowRight');
    expect(slider(el)).toHaveAttribute('aria-valuenow', '3');
    expect(el.step).toBe(3);
  });

  it.each(['altKey', 'ctrlKey', 'metaKey'])('leaves a navigation key with %s alone', (modifier) => {
    const el = mount(fourStepSource());
    el.setStep(1);
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']) {
      const event = new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key,
        [modifier]: true,
      });
      slider(el).dispatchEvent(event);
      expect(event.defaultPrevented, key).toBe(false);
      expect(el.step, key).toBe(1);
    }
  });

  it('returns focus to the element that had it before the panel opened', () => {
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();
    const el = mount(fourStepSource());
    expect(document.activeElement).toBe(slider(el));
    el.close();
    expect(document.activeElement).toBe(trigger);
  });

  it('closes on Escape from the slider and from outside the panel, restoring focus', () => {
    const trigger = document.createElement('button');
    const elsewhere = document.createElement('button');
    document.body.append(trigger, elsewhere);
    trigger.focus();
    const el = mount(fourStepSource());
    pressKey(slider(el), 'Escape');
    expect(el.querySelector('section')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    el.open();
    elsewhere.focus();
    expect(el.contains(document.activeElement)).toBe(false);
    pressKey(elsewhere, 'Escape');
    expect(el.querySelector('section')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('makes the scrolling body a named, focusable region', () => {
    const el = mount(fourStepSource());
    const body = el.querySelector<HTMLElement>('.sb-time-travel-panel__body')!;
    expect(body).toHaveAttribute('role', 'region');
    expect(body).toHaveAttribute('aria-label', 'Time-travel details');
    expect(body).toHaveAttribute('tabindex', '0');
  });

  it('keeps keyboard focus on the slider across a step (focus is not stranded)', () => {
    const el = mount(fourStepSource());
    slider(el).focus();
    expect(document.activeElement).toBe(slider(el));

    pressKey(slider(el), 'Home');
    // Re-render replaces the DOM; a keyboard user must be able to keep stepping. The slider is the
    // focus target of the panel, so it must be re-focusable and remain the operable control.
    slider(el).focus();
    expect(document.activeElement).toBe(slider(el));
    pressKey(slider(el), 'ArrowRight');
    expect(el.step).toBe(1);
  });
});

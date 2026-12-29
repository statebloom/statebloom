// `<sb-error-state>` recovery actions with real input.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { mountElement, update } from './elements.test.support.js';
import { defineErrorState } from './error-state.js';

beforeAll(() => defineErrorState());
afterEach(() => document.body.replaceChildren());

describe('<sb-error-state>', () => {
  it('reports each action with one event that names it', async () => {
    const element = mountElement('sb-error-state', {
      actionLabel: 'Retry',
      message: 'Load failed',
      secondaryActionLabel: 'Go back',
    });
    const heard: string[] = [];
    element.addEventListener('action-activate', (event) => heard.push(event.detail.action));
    const [retry, back] = element.querySelectorAll('button');
    await userEvent.click(retry!);
    await userEvent.click(back!);
    expect(heard).toEqual(['primary', 'secondary']);
  });

  it('keeps focus on a pending action and ignores it until it is done', async () => {
    const element = mountElement('sb-error-state', {
      actionLabel: 'Retry',
      message: 'Load failed',
    });
    const heard = vi.fn();
    element.addEventListener('action-activate', heard);
    const retry = element.querySelector('button')!;
    retry.focus();
    await update(element, { actionPending: true });
    await userEvent.keyboard('{Enter}');
    expect(document.activeElement).toBe(retry);
    expect(heard).not.toHaveBeenCalled();
    await update(element, { actionPending: false });
    await userEvent.keyboard('{Enter}');
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

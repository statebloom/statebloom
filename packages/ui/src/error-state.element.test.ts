// `<sb-error-state>` recovery actions with real input.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { mountElement } from './elements.test.support.js';
import { defineErrorState } from './errorState.js';

beforeAll(() => defineErrorState());
afterEach(() => document.body.replaceChildren());

describe('<sb-error-state>', () => {
  it('reports each action through its callback and one event that names it', async () => {
    const onActivate = vi.fn();
    const element = mountElement('sb-error-state', {
      action: { label: 'Retry', onActivate },
      message: 'Load failed',
      secondaryAction: { label: 'Go back' },
    });
    const heard: string[] = [];
    element.addEventListener('error-state-action', (event) => heard.push(event.detail.action));
    const [retry, back] = element.querySelectorAll('button');
    await userEvent.click(retry!);
    await userEvent.click(back!);
    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(heard).toEqual(['primary', 'secondary']);
  });

  it('keeps focus on a pending action and ignores it until it is done', async () => {
    const element = mountElement('sb-error-state', {
      action: { label: 'Retry' },
      message: 'Load failed',
    });
    const heard = vi.fn();
    element.addEventListener('error-state-action', heard);
    const retry = element.querySelector('button')!;
    retry.focus();
    element.configuration = { action: { label: 'Retry', pending: true }, message: 'Load failed' };
    await userEvent.keyboard('{Enter}');
    expect(document.activeElement).toBe(retry);
    expect(heard).not.toHaveBeenCalled();
    element.configuration = { action: { label: 'Retry' }, message: 'Load failed' };
    await userEvent.keyboard('{Enter}');
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

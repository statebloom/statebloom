// Documented interactions of the error state's recovery actions, driven with real input in each engine.
import './test-setup.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from '@statebloom/view/view';
import { errorState } from './errorState.js';

afterEach(() => document.body.replaceChildren());

describe('error state with real input', () => {
  it('a click and Enter run the matching action', async () => {
    const retry = vi.fn();
    const back = vi.fn();
    render(
      errorState({
        message: 'Could not load.',
        actionLabel: 'Retry',
        secondaryActionLabel: 'Go back',
        onActionActivate: ({ action }) => (action === 'primary' ? retry() : back()),
      }),
      document.body
    );
    const [first, second] = [...document.querySelectorAll('button')];
    await userEvent.click(first!);
    expect(retry).toHaveBeenCalledTimes(1);
    second!.focus();
    await userEvent.keyboard('{Enter}');
    expect(back).toHaveBeenCalledTimes(1);
  });
});

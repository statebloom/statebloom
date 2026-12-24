// `<sb-reject-notice>` in a host that owns the rejects: focus after the user resolves one.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { mountElement } from './elements.test.support.js';
import { defineRejectNotice, type RejectNoticeReject } from './reject-notice.js';

beforeAll(() => defineRejectNotice());
afterEach(() => document.body.replaceChildren());

function mountApp(ids: readonly string[], whenEmpty: 'keep' | 'remove') {
  const origin = document.createElement('button');
  origin.textContent = 'Edit';
  document.body.append(origin);
  let rejects: readonly RejectNoticeReject[] = ids.map((intentId) => ({ intentId }));
  const reapply = vi.fn();
  const configuration = () => ({
    reapply,
    rejects,
    returnFocus: () => origin,
    store: {
      acknowledgeReject: (id: string) => {
        rejects = rejects.filter((reject) => reject.intentId !== id);
        if (rejects.length === 0 && whenEmpty === 'remove') element.remove();
        else element.configuration = configuration();
      },
    },
  });
  const element = mountElement('sb-reject-notice', configuration());
  const button = (id: string, label: string): HTMLButtonElement =>
    [...element.querySelectorAll<HTMLButtonElement>(`[data-reject-id="${id}"] button`)].find(
      (candidate) => candidate.textContent.trim() === label
    )!;
  return { button, element, origin, reapply };
}

describe('<sb-reject-notice>', () => {
  it('retries a write, then moves focus to the next notice', async () => {
    const { button, element, reapply } = mountApp(['a', 'b'], 'keep');
    await userEvent.click(button('a', 'Retry'));
    expect(reapply).toHaveBeenCalledWith({ intentId: 'a' });
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(element.querySelector('[data-reject-id="b"]'))
    );
  });

  it.each(['keep', 'remove'] as const)(
    'returns focus once nothing is listed (the host chose to %s the element)',
    async (whenEmpty) => {
      const { button, origin } = mountApp(['a'], whenEmpty);
      await userEvent.click(button('a', 'Discard'));
      await vi.waitFor(() => expect(document.activeElement).toBe(origin));
    }
  );
});

// @vitest-environment happy-dom
// The table page after its filter matched nothing, and the way back.
import { screen, within } from '@testing-library/dom';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { mount, registerAutoCleanup } from '@statebloom/testing';
import { describe, expect, it } from 'vitest';
import './tasks-page';

registerAutoCleanup();

function setup() {
  const { el } = mount('sb-tasks-page');
  const view = within(el);
  return { el, filter: view.getByRole('searchbox'), user: userEvent.setup(), view };
}

describe('the tasks page', () => {
  it('shows the tasks the filter matches', async () => {
    const { filter, user, view } = setup();
    await user.type(filter, 'budget');
    expect(view.getByText(/^8 of 40 tasks/)).toBeTruthy();
    expect(view.getByRole('grid', { name: 'Tasks' }).getAttribute('aria-rowcount')).toBe('9');
  });

  it('has no violations when nothing matches, and gets back to the field', async () => {
    const { el, filter, user, view } = setup();
    await user.type(filter, 'zebra');
    expect(view.queryByRole('grid')).toBeNull();
    expect(view.getByRole('heading', { name: 'No task matches “zebra”' })).toBeTruthy();
    expect((await axe.run(el)).violations.map(({ id }) => id)).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'Clear the filter' }));
    expect(filter).toHaveProperty('value', '');
    expect(document.activeElement).toBe(filter);
    expect(view.getByRole('grid', { name: 'Tasks' })).toBeTruthy();
  });
});

import { effect, render, type TemplateResult } from '@statebloom/view';

/**
 * A container that re-renders `template` whenever a signal read inside it changes. The template
 * functions of `@statebloom/ui` are not reactive themselves, so a demo whose options depend on a
 * signal (the current page, a pending flag) renders through this.
 */
export function live(template: () => TemplateResult): HTMLElement {
  const container = document.createElement('div');
  effect(() => {
    render(template(), container);
  });
  return container;
}

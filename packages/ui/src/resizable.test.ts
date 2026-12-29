// Pure unit coverage for `resizable.ts`'s class-string functions. No DOM here (see
// `resizable.a11y.test.ts` for the mounted-primitive integration coverage).
// `cn` merges Tailwind conflicts only once the merge entry is loaded (a host does so at boot).
import './merge.js';
import { describe, expect, it } from 'vitest';
import {
  resizableClass,
  resizableGutterClass,
  resizableHandleClass,
  resizablePaneClass,
  resizableStepClass,
} from './resizable.js';

describe('resizableHandleClass', () => {
  it('draws the divider for both orientations from the data-orientation the element writes', () => {
    const cls = resizableHandleClass();
    expect(cls).toContain('sb:data-[orientation=vertical]:before:border-s-2');
    expect(cls).toContain('sb:data-[orientation=horizontal]:before:border-t-2');
  });

  it('draws the divider with a border, which forced colors keep, not a background', () => {
    expect(resizableHandleClass()).not.toMatch(/before:bg-/);
  });

  it('marks dragging with a wider line and Highlight under forced colors, not colour alone', () => {
    const cls = resizableHandleClass();
    expect(cls).toContain('sb:data-[orientation=vertical]:data-[dragging]:before:border-s-4');
    expect(cls).toContain('sb:data-[orientation=horizontal]:data-[dragging]:before:border-t-4');
    expect(cls).toContain('sb:forced-colors:data-[dragging]:before:[border-color:Highlight]');
  });

  it('carries a focus-visible ring and the target floor on both axes', () => {
    const cls = resizableHandleClass();
    expect(cls).toContain('sb:focus-visible:ring-focus');
    expect(cls).toContain('sb:min-h-[var(--sb-target-min,24px)]');
    expect(cls).toContain('sb:min-w-[var(--sb-target-min,24px)]');
  });

  it('merges a caller class last (override contract)', () => {
    const cls = resizableHandleClass({ class: 'hover:bg-surface-muted' });
    expect(cls).toContain('hover:bg-surface-muted');
    expect(cls).not.toContain('sb:hover:bg-accent-soft');
  });
});

describe('resizableStepClass', () => {
  it('is a square button with the target floor and a focus-visible ring', () => {
    const cls = resizableStepClass();
    expect(cls).toContain('sb:size-6');
    expect(cls).toContain('sb:min-h-[var(--sb-target-min,24px)]');
    expect(cls).toContain('sb:min-w-[var(--sb-target-min,24px)]');
    expect(cls).toContain('sb:focus-visible:ring-focus');
  });

  it('mutes a data-disabled button, with GrayText under forced colors', () => {
    const cls = resizableStepClass();
    expect(cls).toContain('sb:data-[disabled]:text-text-muted');
    expect(cls).toContain('sb:data-[disabled]:hover:text-text-muted');
    expect(cls).toContain('sb:forced-colors:data-[disabled]:[color:GrayText]');
  });

  it('merges a caller class last', () => {
    expect(resizableStepClass({ class: 'size-8' })).not.toContain('sb:size-6');
  });
});

describe('resizable container classes', () => {
  it('only stacked panes get a fixed block size, keyed off the state the element writes', () => {
    const cls = resizableClass();
    expect(cls).toContain('sb:state-horizontal:h-64');
    expect(cls).not.toMatch(/(^|\s)(?:sb:)?h-\d/);
  });

  it('never sets display or flex direction, which the element writes inline', () => {
    for (const cls of [resizableClass(), resizablePaneClass()]) {
      expect(cls).not.toMatch(/(^|\s)(?:sb:)?(flex|flex-row|flex-col|grid)(\s|$)/);
    }
  });

  it('the gutter switches its grid axis from the parent host orientation', () => {
    const cls = resizableGutterClass();
    expect(cls).toContain('sb:grid-rows-[minmax(0,1fr)_auto_auto]');
    expect(cls).toContain('sb:[:state(horizontal)>&]:grid-cols-[minmax(0,1fr)_auto_auto]');
  });

  it('a pane can shrink below its content and scrolls instead of overflowing the host', () => {
    const cls = resizablePaneClass();
    expect(cls).toContain('sb:min-w-0');
    expect(cls).toContain('sb:min-h-0');
    expect(cls).toContain('sb:overflow-auto');
  });

  it('every part merges a caller class last', () => {
    expect(resizableClass({ class: 'data-[orientation=horizontal]:h-96' })).not.toContain(
      'data-[orientation=horizontal]:h-64'
    );
    expect(resizablePaneClass({ class: 'p-2' })).not.toContain('sb:p-4');
    expect(resizableGutterClass({ class: 'gap-2' })).not.toContain('sb:gap-1');
  });
});

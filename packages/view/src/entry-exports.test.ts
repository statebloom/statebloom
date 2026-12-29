// Public names an adopter needs from this package's entry points. The type assertions are
// enforced by `tsc` (this package's tsconfig covers `src/**/*`, test files included); the runtime
// assertions keep the file a test vitest executes.
import { describe, expect, it } from 'vitest';
import type { ProjectionDelta as BoundariesProjectionDelta } from '@statebloom/boundaries';
import { MountHost, MountHostFlushLoopError } from './controllers.js';
import { DefineViewFlushLoopError } from './index.js';
import type { DeltaSink, ProjectionDelta } from './virtual-list-entry.js';
import type * as overlays from './overlays/index.js';
import type * as primitives from './primitives.js';

type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

describe('flush-loop error classes', () => {
  it('the root and /controllers export the error classes the runtime throws', () => {
    expect(DefineViewFlushLoopError.prototype).toBeInstanceOf(Error);
    expect(MountHostFlushLoopError.prototype).toBeInstanceOf(Error);
  });

  it('a MountHost flush loop throws the exported class', () => {
    const host = new MountHost(() => {});
    host.addController({ hostUpdated: () => host.requestUpdate() });
    expect(() => host.connect()).toThrow(MountHostFlushLoopError);
  });
});

describe('ProjectionDelta re-export', () => {
  it('/virtual-list names the same delta type DeltaSink.apply takes', () => {
    const same: Equals<ProjectionDelta<string>, BoundariesProjectionDelta<string>> = true;
    const applied: Equals<
      Parameters<DeltaSink<string>['apply']>[0],
      ProjectionDelta<string>
    > = true;
    expect([same, applied]).toEqual([true, true]);
  });
});

describe('HTMLElementTagNameMap', () => {
  it('the default-prefix tags resolve to their element classes', () => {
    const accordion: Equals<HTMLElementTagNameMap['sb-accordion'], primitives.AccordionElement> =
      true;
    const radio: Equals<HTMLElementTagNameMap['sb-radio-group'], primitives.RadioGroupElement> =
      true;
    const toggle: Equals<HTMLElementTagNameMap['sb-toggle'], primitives.ToggleElement> = true;
    const resizable: Equals<HTMLElementTagNameMap['sb-resizable'], primitives.ResizableElement> =
      true;
    const select: Equals<HTMLElementTagNameMap['sb-select-item'], overlays.SelectItemElement> =
      true;
    const overlay: Equals<HTMLElementTagNameMap['sb-overlay'], overlays.OverlayElement> = true;
    const tooltip: Equals<HTMLElementTagNameMap['sb-tooltip'], overlays.TooltipElement> = true;
    expect([accordion, radio, toggle, resizable, select, overlay, tooltip]).not.toContain(false);
  });
});

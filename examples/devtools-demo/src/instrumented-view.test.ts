// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import {
  getInspectableComponents,
  installDefineViewProfiler,
  resetInspectables,
} from '@statebloom/view/dev';
import { INSTRUMENTED_VIEW_TAG } from './instrumented-view.js';

afterEach(() => {
  installDefineViewProfiler(false);
  resetInspectables();
  document.body.replaceChildren();
});

describe('instrumented-view example', () => {
  it('appears in the inspection registry with redacted apiKey', () => {
    installDefineViewProfiler();
    document.body.append(document.createElement(INSTRUMENTED_VIEW_TAG));
    const entry = getInspectableComponents().find((c) => c.name === INSTRUMENTED_VIEW_TAG);
    expect(entry).toBeDefined();
    expect(entry!.peekInput('apiKey')).toEqual({ kind: 'redacted' });
    expect(entry!.describeInputs().some((d) => d.name === 'apiKey')).toBe(true);
  });
});

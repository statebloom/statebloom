// @vitest-environment node
// Node only: reads the source files through `node:fs`.
//
// Contract test for the diagnostic registry: codes and anchors are public, so they are unique and
// frozen, and every dev check that reports through `emitDiagnostic` takes its code from the registry.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DefineViewFlushLoopError, MountHostFlushLoopError } from './define-view-errors.js';
import {
  DEFINE_VIEW_FLUSH_LOOP,
  DIAGNOSTICS,
  DIAGNOSTICS_PAGE_URL,
  findDiagnostic,
  LATENCY_BUDGET_EXCEEDED,
  MOUNT_HOST_FLUSH_LOOP,
  REACTIVE_CYCLE,
} from './diagnostic-registry.js';
import { LatencyBudgetError } from './latency-budget.js';
import { ReactiveCycleError } from './signals.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../..');

// Every code ever released, with its anchor and its former name. A code is never renumbered, reused or
// removed and an anchor is never renamed, so an entry here only ever gains neighbours. Adding a
// diagnostic means registering it and appending it here; nothing else edits this table.
const FROZEN: Readonly<Record<string, { readonly anchor: string; readonly name: string }>> = {
  SB101: { anchor: 'unregistered-custom-element', name: 'UNREGISTERED_ELEMENT' },
  SB102: { anchor: 'custom-element-registration-safety', name: 'REGISTRATION_COLLISION' },
  SB103: { anchor: 'duplicate-runtime-copies', name: 'DUPLICATE_RUNTIME' },
  SB104: { anchor: 'mount-host-flush-loop', name: 'MOUNT_HOST_FLUSH_LOOP' },
  SB105: { anchor: 'define-view-flush-loop', name: 'DEFINE_VIEW_FLUSH_LOOP' },
  SB106: { anchor: 'mount-host-compose', name: 'MOUNT_HOST_COMPOSE' },
  SB107: { anchor: 'render-error-contained', name: 'RENDER_ERROR_CONTAINED' },
  SB201: { anchor: 'bare-signal-read', name: 'SIGNAL_STRINGIFIED' },
  SB202: { anchor: 'inert-key-attribute', name: 'INERT_KEY_ATTRIBUTE' },
  SB203: { anchor: 'top-level-signal-read', name: 'STRICT_READ_UNTRACKED' },
  SB204: { anchor: 'signal-polling', name: 'SIGNAL_POLLING' },
  SB205: { anchor: 'reactive-cycle', name: 'REACTIVE_CYCLE' },
  SB206: { anchor: 'cleanup-outside-scope', name: 'CLEANUP_OUTSIDE_SCOPE' },
  SB207: { anchor: 'style-properties-position', name: 'STYLE_PROPERTIES_POSITION' },
  SB208: { anchor: 'script-url-refused', name: 'SCRIPT_URL_REFUSED' },
  SB209: { anchor: 'script-binding-refused', name: 'SCRIPT_BINDING_REFUSED' },
  SB210: { anchor: 'event-handler-attribute', name: 'EVENT_HANDLER_ATTRIBUTE' },
  SB211: { anchor: 'unmarked-markup-binding', name: 'UNMARKED_MARKUP_BINDING' },
  SB212: { anchor: 'unmarked-script-address', name: 'UNMARKED_SCRIPT_ADDRESS' },
  SB213: { anchor: 'unsafe-directive-import', name: 'UNSAFE_DIRECTIVE_IMPORT' },
  SB214: { anchor: 'renders-between-frames', name: 'RENDERS_BETWEEN_FRAMES' },
  SB215: { anchor: 'effect-outlives-element', name: 'EFFECT_OUTLIVES_ELEMENT' },
  SB301: { anchor: 'callback-prop-intercepted', name: 'CALLBACK_PROP_INTERCEPTED' },
  SB302: { anchor: 'invalid-attribute-value', name: 'INVALID_ATTRIBUTE_FALLBACK' },
  SB303: { anchor: 'undeclared-event', name: 'UNDECLARED_EVENT' },
  SB304: { anchor: 'duplicate-attribute-name', name: 'DUPLICATE_ATTRIBUTE_NAME' },
  SB305: { anchor: 'input-in-two-channels', name: 'INPUT_IN_TWO_CHANNELS' },
  SB306: { anchor: 'reserved-content-input', name: 'RESERVED_CONTENT_INPUT' },
  SB307: { anchor: 'empty-event-name', name: 'EMPTY_EVENT_NAME' },
  SB308: { anchor: 'invalid-css-state-name', name: 'INVALID_CSS_STATE_NAME' },
  SB309: { anchor: 'missing-required-option', name: 'MISSING_REQUIRED_OPTION' },
  SB310: { anchor: 'unusable-children', name: 'UNUSABLE_CHILDREN' },
  SB311: { anchor: 'option-of-authored-control', name: 'OPTION_OF_AUTHORED_CONTROL' },
  SB312: { anchor: 'form-associated-option', name: 'FORM_ASSOCIATED_OPTION' },
  SB313: { anchor: 'captured-children-changed', name: 'CAPTURED_CHILDREN_CHANGED' },
  SB401: { anchor: 'virtual-list-row-identity', name: 'VLIST_RANK_IDENTITY' },
  SB402: { anchor: 'unregistered-icon', name: 'UNREGISTERED_ICON' },
  SB403: { anchor: 'hand-built-overlay', name: 'HAND_BUILT_OVERLAY' },
  SB404: { anchor: 'nested-menu', name: 'NESTED_MENU' },
  SB405: { anchor: 'unnamed-control', name: 'UNNAMED_CONTROL' },
  SB406: { anchor: 'control-role-conflict', name: 'CONTROL_ROLE_CONFLICT' },
  SB407: { anchor: 'untranslated-text', name: 'UNTRANSLATED_TEXT' },
  SB408: { anchor: 'too-many-cells', name: 'TOO_MANY_CELLS' },
  SB409: { anchor: 'selection-column-setup', name: 'SELECTION_COLUMN_SETUP' },
  SB410: { anchor: 'row-height-length', name: 'ROW_HEIGHT_LENGTH' },
  SB411: { anchor: 'row-growth-setup', name: 'ROW_GROWTH_SETUP' },
  SB412: { anchor: 'form-without-novalidate', name: 'FORM_WITHOUT_NOVALIDATE' },
  SB413: { anchor: 'pinned-column-order', name: 'PINNED_COLUMN_ORDER' },
  SB414: { anchor: 'shortcut-setup', name: 'SHORTCUT_SETUP' },
  SB415: { anchor: 'missing-stylesheet', name: 'MISSING_STYLESHEET' },
  SB501: { anchor: 'store-data-any-cast', name: 'STORE_DATA_ANY_CAST' },
  SB601: { anchor: 'latency-budget-exceeded', name: 'LATENCY_BUDGET_EXCEEDED' },
};

describe('diagnostic registry', () => {
  it('gives every diagnostic a unique SB code, anchor and name', () => {
    for (const key of ['code', 'anchor', 'name'] as const) {
      const values = DIAGNOSTICS.map((entry) => entry[key]);
      expect(new Set(values).size, `duplicate ${key}`).toBe(values.length);
    }
    for (const entry of DIAGNOSTICS) {
      expect(entry.code).toMatch(/^SB[1-6]\d{2}$/);
      expect(entry.anchor).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
      expect(entry.url).toBe(`${DIAGNOSTICS_PAGE_URL}#${entry.anchor}`);
      expect(entry.rewrite.length).toBeGreaterThan(0);
      expect(entry.sources.length).toBeGreaterThan(0);
    }
  });

  it('never changes or drops a released code, anchor or name', () => {
    const current = Object.fromEntries(
      DIAGNOSTICS.map((entry) => [entry.code, { anchor: entry.anchor, name: entry.name }])
    );
    expect(current).toMatchObject(FROZEN);
    expect(Object.keys(current).sort()).toEqual(Object.keys(FROZEN).sort());
  });

  // Only sources under packages/ are checked here; an entry may also name a `scripts/` file, which
  // this test does not look for.
  it('names real source files for every diagnostic', () => {
    const packaged = DIAGNOSTICS.flatMap((entry) => entry.sources).filter((source) =>
      source.startsWith('packages/')
    );
    expect(packaged.length).toBeGreaterThan(0);
    for (const source of packaged) {
      expect(() => readFileSync(join(repoRoot, source), 'utf8'), source).not.toThrow();
    }
  });

  it('takes the code of every emitDiagnostic call from the registry', () => {
    const emitters = readdirSync(here)
      .filter((file) => file.endsWith('.ts') && !/\.test(\.support)?\.ts$/.test(file))
      .filter((file) => file !== 'diagnostics.ts')
      .filter((file) => readFileSync(join(here, file), 'utf8').includes('emitDiagnostic('));
    expect(emitters.length).toBeGreaterThan(0);
    for (const file of emitters) {
      const text = readFileSync(join(here, file), 'utf8');
      expect(text, `${file} must import its entry from ./diagnostic-registry.js`).toContain(
        './diagnostic-registry.js'
      );
      expect(text, `${file} must not hand-write a diagnostic code`).not.toMatch(/code:\s*['"`]/);
    }
  });

  it('gives the always-on runtime errors their registry code and docs link', () => {
    const report = { budgetMs: 1, durationMs: 2, name: 'x', withinBudget: false };
    const cases = [
      [new ReactiveCycleError('boom'), REACTIVE_CYCLE],
      [new MountHostFlushLoopError('boom'), MOUNT_HOST_FLUSH_LOOP],
      [new DefineViewFlushLoopError('boom'), DEFINE_VIEW_FLUSH_LOOP],
      [new LatencyBudgetError(report), LATENCY_BUDGET_EXCEEDED],
    ] as const;
    for (const [error, entry] of cases) {
      expect(error.message).toContain(`[${entry.code}]`);
      expect(error.message).toContain(entry.url);
    }
  });

  it('finds an entry by code, anchor or former name, ignoring case', () => {
    const entry = findDiagnostic('SB201');
    expect(entry?.anchor).toBe('bare-signal-read');
    expect(findDiagnostic('sb201')).toBe(entry);
    expect(findDiagnostic('bare-signal-read')).toBe(entry);
    expect(findDiagnostic('signal_stringified')).toBe(entry);
    expect(findDiagnostic('SB999')).toBeUndefined();
  });
});

// `safeUrl` against the engine's own URL parser, in each engine.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from 'vitest/browser';
import { capture } from './diagnostics.js';
import { safeUrl } from './index.js';
import { isScriptUrl } from './safe-url.js';
import { parsesAsScriptUrl, urlCases } from './safe-url.test.support.js';

const SCRIPT_PROTOCOL = /^(?:javascript|vbscript|data):$/;

// Firefox does not read `data:` with a tab or line break inside the scheme as `data:`, in `new URL()`,
// in a link or in both. `safeUrl` refuses it there too.
const BROKEN_DATA_SCHEME = /^[ \t]*(?!data:)d[\t\n\r]*a[\t\n\r]*t[\t\n\r]*a[\t\n\r]*:/i;

let diagnostics: ReturnType<typeof capture>;

beforeEach(() => {
  diagnostics = capture();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  diagnostics.stop();
  vi.restoreAllMocks();
});

describe('safeUrl', () => {
  it.each([
    'javascript:alert(1)',
    'vbscript:msgbox(1)',
    'data:text/html,<script>alert(1)</script>',
    '  javascript:alert(1)',
    '\u0000\u0001\u001f javascript:alert(1)',
    'java\tscript:alert(1)',
    'java\r\nscript\n:alert(1)',
    '\tda\nta:text/html,x',
    'JaVaScRiPt:alert(1)',
    'VBSCRIPT:x',
    'Data:text/html,x',
  ])('refuses %j', (url) => {
    expect(safeUrl(url)).toBeUndefined();
  });

  it.each([
    '',
    '/',
    'projects/7?tab=files#top',
    '//other.example/x',
    'http://example.com/',
    'https://example.com/',
    'mailto:maya@example.com',
    'tel:+15550100',
    'blob:https://example.com/0b2b3c1e',
    'sms:+15550100',
    'web+app:open',
    './javascript:x',
    '?q=javascript:x',
    '#javascript:x',
    'javascript',
    // Passed as written, spaces and all.
    ' https://example.com/a b ',
    // The URL parser reads each of these as a relative URL.
    '\u00a0javascript:x',
    '\ufeffjavascript:x',
    'java\u0000script:x',
    'javascript%3Ax',
  ])('passes %j unchanged', (url) => {
    expect(safeUrl(url)).toBe(url);
  });

  it('agrees with new URL() and with <a href> for every generated URL', () => {
    const link = document.createElement('a');
    const cases = urlCases();
    const passedScript: string[] = [];
    const refusedOther: string[] = [];
    for (const url of cases) {
      link.setAttribute('href', url);
      const readings = [parsesAsScriptUrl(url), SCRIPT_PROTOCOL.test(link.protocol)];
      if (!isScriptUrl(url) && readings.includes(true)) passedScript.push(url);
      if (isScriptUrl(url) && readings.includes(false)) refusedOther.push(url);
    }
    // The security property: it holds in every engine, with no exception.
    expect(passedScript).toEqual([]);
    expect(refusedOther).toEqual(
      server.browser === 'firefox' ? cases.filter((url) => BROKEN_DATA_SCHEME.test(url)) : []
    );
    // Both answers are well represented.
    const refused = cases.filter(isScriptUrl).length;
    expect(refused).toBeGreaterThan(200);
    expect(cases.length - refused).toBeGreaterThan(200);
  });

  it('checks the text a value from untyped code turns into, and returns that text', () => {
    const untyped = safeUrl as (url: unknown) => string | undefined;
    expect(untyped(['javascript:alert(1)'])).toBeUndefined();
    expect(untyped(new URL('javascript:alert(1)'))).toBeUndefined();
    expect(untyped(new URL('https://example.com/a'))).toBe('https://example.com/a');
    expect(untyped(7)).toBe('7');
    // As in an attribute binding.
    expect(untyped(undefined)).toBe('');
    expect(untyped(null)).toBe('');
    // Safe when read first, script when read again.
    let reads = 0;
    const shifting = { toString: () => (reads++ === 0 ? '/safe' : 'javascript:alert(1)') };
    expect(untyped(shifting)).toBe('/safe');
    expect(reads).toBe(1);
  });

  it('reports each refused URL once, by code, without printing it', () => {
    safeUrl('javascript:steal("report-a")');
    safeUrl('javascript:steal("report-a")');
    safeUrl('data:text/html,report-b');
    safeUrl('/report-c');
    expect(diagnostics.events.map((event) => event.code)).toEqual(['SB208', 'SB208']);
    for (const { message } of diagnostics.events) {
      expect(message).toContain('https://docs.statebloom.dev/diagnostics/#script-url-refused');
      expect(message).not.toMatch(/steal|report-|text\/html/);
    }
  });
});

// Test-only helper for the `*.browser.test.ts` files of `view`, `ui` and `local-first`: serves a page
// from a loopback origin under the policy of `content-security-policy.ts`, and fails the file when a
// browser reports a violation. WebKit sends no report from a worker. The other packages import the compiled file from this package's
// `dist`. The `.test.` in the name keeps it out of the published package, and the name does not match
// Vitest's `*.test.ts` include.
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

import {
  PAGE_POLICY,
  policyHeader,
  type ContentSecurityPolicy,
} from './content-security-policy.js';

const CONTENT_TYPES: Record<string, string> = {
  css: 'text/css',
  html: 'text/html',
  js: 'text/javascript',
  ts: 'text/javascript',
  wasm: 'application/wasm',
};

const REPORT_PATH = '/csp-report';

/** What a browser posts to a `report-uri`. */
interface ViolationReport {
  'csp-report': {
    'blocked-uri'?: string;
    'line-number'?: number;
    'source-file'?: string;
    'violated-directive': string;
  };
}

export interface PolicyPage {
  /**
   * Adds a page that links `sheets`, in this order, before its `</head>`, and returns its address. For
   * a file whose tests differ in markup and styles.
   */
  add: (markup: string, sheets?: readonly string[]) => string;
  /** Stops the server. Rejects when a browser reported a violation. Close the browser first. */
  close: () => Promise<void>;
  /** The address of the page at `/`. */
  url: string;
  /** What the browsers have reported so far. A report arrives shortly after its violation. */
  violations: () => readonly string[];
}

export interface PolicyPageOptions {
  /** Tells which violations the test causes on purpose. They do not fail the file. */
  deliberate?: (violation: string) => boolean;
  /** Answers a request itself, for one that is not a file, and returns true. */
  handle?: (url: URL, respond: (body?: string) => void, request: IncomingMessage) => boolean;
  /** The policy of the response for `path`; none when undefined. `PAGE_POLICY` when absent. */
  policy?: (path: string) => ContentSecurityPolicy | undefined;
}

/** Serves `files` by path. `/` is the page; the content type follows the extension. */
export async function servePolicyPage(
  files: Readonly<Record<string, string | Uint8Array>>,
  { deliberate = () => false, handle, policy = () => PAGE_POLICY }: PolicyPageOptions = {}
): Promise<PolicyPage> {
  const violations: string[] = [];
  const added = new Map<string, string>();
  const sheetPaths = new Map<string, string>();
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    if (path === REPORT_PATH) {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        const { 'csp-report': report }: ViolationReport = JSON.parse(body);
        const at = `${report['source-file'] ?? 'the page'}:${report['line-number'] ?? ''}`;
        violations.push(`${report['violated-directive']} ${report['blocked-uri'] ?? ''} at ${at}`);
        res.writeHead(204).end();
      });
      return;
    }
    if (handle?.(url, (body) => res.end(body), req) === true) return;
    const body = added.get(path) ?? files[path];
    const directives = policy(path);
    if (directives !== undefined) {
      res.setHeader(
        'content-security-policy',
        policyHeader({ ...directives, 'report-uri': [REPORT_PATH] })
      );
    }
    const extension = /\.(\w+)$/.exec(path)?.[1] ?? 'html';
    res.setHeader('content-type', CONTENT_TYPES[extension] ?? 'application/octet-stream');
    res.statusCode = body === undefined ? 404 : 200;
    res.end(body);
  });
  const listening = Promise.withResolvers<void>();
  server.listen(0, '127.0.0.1', listening.resolve);
  await listening.promise;
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    add(markup, sheets = []) {
      if (!markup.includes('</head>')) throw new Error('the markup of a page has no </head>');
      const links = sheets.map((sheet) => {
        const path = sheetPaths.get(sheet) ?? `/added-${added.size}.css`;
        sheetPaths.set(sheet, path);
        added.set(path, sheet);
        return `<link rel="stylesheet" href="${path}">`;
      });
      const path = `/added-${added.size}.html`;
      added.set(path, markup.replace('</head>', `${links.join('')}</head>`));
      return origin + path;
    },
    async close() {
      const closed = Promise.withResolvers<void>();
      server.close(() => closed.resolve());
      await closed.promise;
      const broken = violations.filter((violation) => !deliberate(violation));
      if (broken.length > 0) {
        throw new Error(`Content-Security-Policy violations:\n${broken.join('\n')}`);
      }
    },
    url: `${origin}/`,
    violations: () => violations,
  };
}

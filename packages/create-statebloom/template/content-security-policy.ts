// The Content-Security-Policy of this app. `npm run dev` and `npm run preview` send it, and the build
// writes it to `dist/_headers`, which Cloudflare Pages and Netlify read. Another host needs the same
// header in its own configuration.
//
// `PAGE_POLICY` is the policy StateBloom's browser tests run under. Add what this app loads from
// another origin, for example `'connect-src': ["'self'", 'https://api.example.com']`.
import { PAGE_POLICY, policyHeader } from '@statebloom/view/content-security-policy';
import type { Plugin } from 'vite';

const policy = { ...PAGE_POLICY };

// The dev server adds a stylesheet that a module imports as a <style> element, which
// `style-src 'self'` blocks. It puts this nonce on the element. The build writes a file instead.
const DEV_NONCE = 'vite-dev';
const devPolicy = { ...policy, 'style-src': [...policy['style-src'], `'nonce-${DEV_NONCE}'`] };

export function contentSecurityPolicy(): Plugin {
  return {
    name: 'content-security-policy',
    config: (_config, { command, isPreview }) => ({
      ...(command === 'serve' && !isPreview ? { html: { cspNonce: DEV_NONCE } } : {}),
      server: { headers: { 'Content-Security-Policy': policyHeader(devPolicy) } },
      preview: { headers: { 'Content-Security-Policy': policyHeader(policy) } },
    }),
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: '_headers',
        source: `/*\n  Content-Security-Policy: ${policyHeader(policy)}\n`,
      });
    },
  };
}

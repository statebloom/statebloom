// Loads a scaffolded app in real browsers and fails when the server sends no Content-Security-Policy,
// when the page breaks it, or when the page does not work under it. The smoke
// (scripts/check-create-statebloom-smoke.mjs) runs it against the app's `vite preview`.
import { chromium, firefox, webkit } from '@playwright/test';

export const ENGINES = { chromium, firefox, webkit };

/** `STATEBLOOM_ENGINES`: a comma-separated subset of the engines; all three when unset. */
export function requestedEngines(raw = process.env.STATEBLOOM_ENGINES) {
  const names = raw ? raw.split(',').map((name) => name.trim()) : Object.keys(ENGINES);
  for (const name of names) {
    if (!Object.hasOwn(ENGINES, name)) {
      throw new Error(`STATEBLOOM_ENGINES: unknown engine "${name}"`);
    }
  }
  return names;
}

// Runs in the page before its own scripts, so it records violations from the first element on.
export function recordViolations() {
  globalThis.policyViolations = [];
  globalThis.document.addEventListener('securitypolicyviolation', (event) => {
    globalThis.policyViolations.push(
      `${event.effectiveDirective} blocked ${event.blockedURI} at ${event.sourceFile}:${event.lineNumber}`
    );
  });
}

/** Uses the page at `url` in each engine of `engines` and throws on anything the policy broke. */
export async function checkScaffoldPolicy(url, engines = requestedEngines()) {
  for (const name of engines) {
    const browser = await ENGINES[name].launch();
    try {
      const page = await browser.newPage();
      const problems = [];
      page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
      await page.addInitScript(recordViolations);
      const response = await page.goto(url, { waitUntil: 'load' });
      const policy = response?.headers()['content-security-policy'];
      if (policy === undefined) throw new Error(`${url} was served without a policy`);

      const button = page.locator('sb-hello-counter button');
      await button.click({ timeout: 10_000 });
      const shown = await page.evaluate(() => {
        const { document } = globalThis;
        return {
          counter: document.querySelector('sb-hello-counter button')?.textContent?.trim(),
          failure: document.getElementById('app-failed') !== null,
          skipLink: globalThis.getComputedStyle(
            /** @type {Element} */ (document.querySelector(String.raw`.sb\:sr-only`))
          ).position,
          violations: globalThis.policyViolations,
        };
      });
      if (shown.counter !== 'count is 1') problems.push(`the counter shows "${shown.counter}"`);
      if (shown.failure) problems.push('the #app-failed message is still in the page');
      if (shown.skipLink !== 'absolute') problems.push('src/app.css did not apply');
      problems.push(...shown.violations);
      if (problems.length > 0) {
        throw new Error(`${url} under "${policy}" in ${name}:\n${problems.join('\n')}`);
      }
      console.log(`[policy] ${name}: ${url} works and breaks no directive`);
    } finally {
      await browser.close();
    }
  }
}

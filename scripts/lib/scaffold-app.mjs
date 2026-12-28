// Uses the application `create-statebloom` writes in real browsers, the way its user does. The smoke
// (scripts/create-statebloom-smoke.mjs) runs it against the application's `vite preview`, in full, and
// against its dev server, where the policy and the module graph differ, in a short form.
//
// In each engine it requires that
//   - the server sends a Content-Security-Policy, and nothing breaks it, throws or logs an error;
//   - a stored theme is there in every frame of a reload, although the system asks for the other one;
//   - axe finds nothing, contrast included, in light and in dark: on both pages, in the open dialog,
//     after a failed save and with an empty result;
//   - a failed save keeps the dialog and the typed text and is said once, and a second try saves;
//   - a link moves focus to the heading of the new page and sets its title;
//   - nothing is cut and only the table scrolls sideways at 320 px, at 200% text and right to left.
import AxeBuilder from '@axe-core/playwright';
import { recordViolations, requestedEngines, ENGINES } from './scaffold-policy.mjs';

const TIMEOUT = 10_000;
const FAILING_TITLE = 'This will fail';

/** Runs in the page before its own scripts: the theme and the background of each frame it paints. */
function recordFrames() {
  const { document, getComputedStyle, requestAnimationFrame } = globalThis;
  globalThis.paintedFrames = [];
  const record = () => {
    const root = document.documentElement;
    globalThis.paintedFrames.push(
      `${root.dataset.theme} ${getComputedStyle(root).backgroundColor}`
    );
    if (globalThis.paintedFrames.length < 30) requestAnimationFrame(record);
  };
  requestAnimationFrame(record);
}

/** Runs in the page: what is cut, or makes the page scroll sideways. The table may scroll. */
function overflowing() {
  const { document, getComputedStyle, innerWidth } = globalThis;
  const root = document.documentElement;
  const name = (el) =>
    `<${el.localName}> "${el.textContent.trim().replaceAll(/\s+/g, ' ').slice(0, 40)}"`;
  const found = [];
  if (root.scrollWidth > root.clientWidth) found.push(`the page is ${root.scrollWidth} px wide`);
  for (const el of document.body.querySelectorAll('*')) {
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    // A field scrolls its text.
    if (el.matches('input')) continue;
    // Not shown, or shown to a screen reader only.
    if (box.width <= 1 || box.height <= 1 || style.visibility === 'hidden') continue;
    const cell = el.matches('[role="gridcell"], [role="columnheader"]');
    if (!cell && el.closest('sb-table') !== null) continue;
    if (
      el.scrollWidth > el.clientWidth + 1 &&
      el.clientWidth > 0 &&
      style.overflowX !== 'visible'
    ) {
      found.push(`${name(el)} is cut at the side`);
    }
    if (el.scrollHeight > el.clientHeight + 1 && /^(?:hidden|clip)$/.test(style.overflowY)) {
      found.push(`${name(el)} is cut at the bottom`);
    }
    if (!cell && (box.left < -1 || box.right > innerWidth + 1)) {
      found.push(`${name(el)} reaches out of the window`);
    }
  }
  return found;
}

/** One page of the application in one browser, and the problems found on it. */
class AppPage {
  constructor(page, url) {
    this.page = page;
    this.url = url;
    this.problems = [];
    this.dialog = page.getByRole('dialog', { name: 'Edit task' });
    this.filter = page.getByRole('searchbox');
    this.grid = page.getByRole('grid', { name: 'Tasks' });
    page.setDefaultTimeout(TIMEOUT);
    page.on('pageerror', (error) => this.problems.push(`page error: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error') this.problems.push(`console: ${message.text()}`);
    });
  }

  expect(holds, problem) {
    if (!holds) this.problems.push(problem);
  }

  async open(path = '') {
    const response = await this.page.goto(new URL(path, this.url).href, { waitUntil: 'load' });
    const policy = response?.headers()['content-security-policy'];
    this.expect(policy !== undefined, `${path || '/'} was served without a policy`);
    await this.page.locator('h1').waitFor();
  }

  async scan(where) {
    const { violations } = await new AxeBuilder({ page: this.page }).analyze();
    for (const { id, nodes } of violations) {
      this.problems.push(`axe ${id} in ${where}: ${nodes.map(({ target }) => target).join(', ')}`);
    }
  }

  async setTheme(theme) {
    await this.page.getByLabel('Theme').selectOption(theme);
  }

  /** Opens the first task, whose title is then `Draft the report 1`, by a click on its row. */
  async openDialog() {
    await this.grid.getByRole('gridcell').first().click();
    await this.dialog.waitFor();
    // The dialog moves focus to its first field just after it shows.
    await this.dialog.locator('input[id]:focus').waitFor();
    return this.dialog.getByLabel('Title');
  }

  /** Fails a save, and saves at the second try. `inspect` runs while the message shows. */
  async failAndSave(inspect = async () => {}) {
    const title = await this.openDialog();
    const save = this.dialog.getByRole('button', { name: 'Save' });
    await title.fill(FAILING_TITLE);
    await save.click();
    const alert = this.dialog.getByRole('alert');
    await alert.filter({ hasText: 'The server did not save this task' }).waitFor();
    this.expect((await title.inputValue()) === FAILING_TITLE, 'a failed save lost the typed text');
    const spoken = await this.page.evaluate(
      () =>
        [
          ...globalThis.document.querySelectorAll('[role="alert"], [role="status"], [aria-live]'),
        ].filter(({ textContent }) => textContent.includes('did not save')).length
    );
    this.expect(spoken === 1, `${spoken} live regions say that the save failed`);
    await inspect();
    await save.click();
    await this.dialog.waitFor({ state: 'detached' });
    await this.grid.getByText(FAILING_TITLE).waitFor();
  }

  async emptyResult() {
    await this.filter.fill('zebra');
    await this.page.getByRole('heading', { name: /^No task matches/ }).waitFor();
  }

  async follow(link, heading) {
    await this.page.getByRole('navigation').getByRole('link', { name: link }).click();
    await this.page.getByRole('heading', { level: 1, name: heading }).waitFor();
    const { focus, title } = await this.page.evaluate(() => ({
      focus: globalThis.document.activeElement.textContent.trim(),
      title: globalThis.document.title,
    }));
    this.expect(focus === heading, `after the link ${link} the focus is on "${focus}"`);
    this.expect(title === `${heading} · StateBloom app`, `the title of ${heading} is "${title}"`);
  }

  async reflow(where) {
    // The table measures its rows again in the frame after the text grew.
    await this.page.evaluate(
      () =>
        new Promise((resolve) => {
          const { requestAnimationFrame } = globalThis;
          requestAnimationFrame(() => requestAnimationFrame(resolve));
        })
    );
    for (const problem of await this.page.evaluate(overflowing)) {
      this.problems.push(`${where}: ${problem}`);
    }
  }

  async done(what) {
    const violations = await this.page.evaluate(() => globalThis.policyViolations);
    const problems = [...this.problems, ...violations];
    if (problems.length > 0) throw new Error(`${this.url}, ${what}:\n${problems.join('\n')}`);
    console.log(`[app] ${what}: ok`);
  }
}

async function withPage(browser, url, options, run) {
  const context = await browser.newContext(options);
  try {
    const page = await context.newPage();
    await page.addInitScript(recordViolations);
    await run(new AppPage(page, url));
  } finally {
    await context.close();
  }
}

/** The whole application in one theme, on a system that asks for the other one. */
async function checkTheme(browser, name, url, theme) {
  const colorScheme = theme === 'dark' ? 'light' : 'dark';
  const viewport = { height: 900, width: 1280 };
  await withPage(browser, url, { colorScheme, viewport }, async (app) => {
    await app.open();
    await app.setTheme(theme);
    const background = await app.page.evaluate(
      () => globalThis.getComputedStyle(globalThis.document.documentElement).backgroundColor
    );
    await app.page.addInitScript(recordFrames);
    await app.page.reload({ waitUntil: 'load' });
    await app.page.waitForFunction(() => globalThis.paintedFrames.length >= 30);
    const frames = new Set(await app.page.evaluate(() => globalThis.paintedFrames));
    app.expect(
      frames.size === 1 && frames.has(`${theme} ${background}`),
      `a reload painted ${[...frames].join(', ')}; the user chose ${theme} ${background}`
    );
    app.expect((await app.page.getByLabel('Theme').inputValue()) === theme, 'the switch forgot it');

    await app.scan('the tasks');
    await app.failAndSave(() => app.scan('the failed save'));
    await app.openDialog();
    await app.scan('the open dialog');
    await app.page.keyboard.press('Escape');
    await app.dialog.waitFor({ state: 'detached' });
    await app.emptyResult();
    await app.scan('the empty result');
    await app.follow('Summary', 'Summary');
    await app.scan('the summary');
    await app.page.goBack();
    await app.page.getByRole('heading', { level: 1, name: 'Tasks' }).waitFor();
    await app.done(`${name}, ${theme}`);
  });
}

const LAYOUTS = [
  { direction: 'ltr', scale: 100, width: 320 },
  { direction: 'rtl', scale: 100, width: 320 },
  { direction: 'ltr', scale: 200, width: 320 },
  { direction: 'rtl', scale: 200, width: 1280 },
];

async function checkLayout(browser, name, url, { direction, scale, width }) {
  const where = `${width} px, ${scale}% text, ${direction}`;
  await withPage(browser, url, { viewport: { height: 800, width } }, async (app) => {
    const arrange = () =>
      app.page.evaluate(
        ([dir, size]) => {
          const root = globalThis.document.documentElement;
          root.dir = dir;
          root.style.fontSize = `${size}%`;
        },
        [direction, scale]
      );
    await app.open('/summary');
    await arrange();
    await app.reflow(`the summary at ${where}`);
    await app.open();
    await arrange();
    await app.reflow(`the tasks at ${where}`);
    await app.failAndSave(() => app.reflow(`the failed save at ${where}`));
    await app.emptyResult();
    await app.reflow(`the empty result at ${where}`);
    await app.done(`${name}, ${where}`);
  });
}

/** Uses the application at `url` in each engine and throws on anything that is wrong. `quick` leaves out
 * the themes, axe and the layouts, which do not depend on the server. */
export async function checkScaffoldApp(url, { engines = requestedEngines(), quick = false } = {}) {
  for (const name of engines) {
    const browser = await ENGINES[name].launch();
    try {
      if (quick) {
        await withPage(browser, url, {}, async (app) => {
          await app.open();
          await app.failAndSave();
          await app.follow('Summary', 'Summary');
          await app.done(name);
        });
        continue;
      }
      for (const theme of ['light', 'dark']) await checkTheme(browser, name, url, theme);
      for (const layout of LAYOUTS) await checkLayout(browser, name, url, layout);
    } finally {
      await browser.close();
    }
  }
}

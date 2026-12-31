// scripts/lib/gallery/text-size.mjs: a check of check:gallery.
//   - text-size: the root font size is doubled, as a browser's font size setting does it, on the
//     page and in each open overlay; no text may be cut off or overlap another element's text where
//     it did not at the usual size, the computed size of each run of text must double, and an
//     overlay must stay inside the viewport. It first proves on a page of its own that it finds a
//     size in pixels, a grid row height in pixels and an overlay that is cut. A browser's text-only
//     zoom is not run.
import { inPage } from './in-page.mjs';
import { OPEN_ACTIONS, visitOverlays, withLayoutPage } from './overlays.mjs';

/** The root font size doubled, which is what a browser's font size setting does. */
const TEXT_SIZE_CSS = 'html { font-size: 200% !important; }';

/**
 * What the text-size check has to find before its silence about the gallery counts: a run with a size
 * in pixels, a grid whose row height is in pixels (the markup and inline styles that `rowHeight: 36`
 * gives the grid of @statebloom/view, with the gallery's line height), and an overlay that is wider
 * than the screen at the doubled size.
 */
const TEXT_SIZE_FIXTURE = `<!doctype html><html lang="en"><body>
<section data-testid="gallery.section.fixture" id="fixture"><div class="gallery-demo">
<p style="font-size: 14px">Fixed size</p>
<div role="grid" data-virtual-list style="line-height: 1.5"><div role="row" style="display: grid; height: 36px; overflow: clip">
<div role="gridcell" style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap">Row of 36px</div>
</div></div>
<button type="button" data-gallery-open popovertarget="cut">Open</button>
<div popover id="cut" role="dialog" style="inset: 0 auto auto 0; margin: 0; width: 50rem">Cut</div>
</div></section></body></html>`;

/**
 * The text of `page`, on it and in each overlay, at the size it has: what is cut off or overlaps,
 * every run's font size, and the overlays that are partly off screen.
 */
async function measureText(page, checked, errors) {
  /** @type {{ items: any[], sizes: Map<any, any>, offScreen: any[], runs: number }} */
  const found = { items: [], sizes: new Map(), offScreen: [], runs: 0 };
  const record = async (roots, section, where) => {
    await page.evaluate(inPage.settled);
    const layout = await page.evaluate(inPage.textLayout, roots);
    found.runs += layout.runs;
    for (const item of [...layout.clipped, ...layout.overlaps]) {
      const inSection = section ?? item.section;
      if (!checked(inSection)) continue;
      found.items.push({
        key: `${where}${item.key}`,
        section: inSection,
        target: item.target,
        message: `${where}${item.message}`,
      });
    }
    for (const run of layout.sizes) {
      const inSection = section ?? run.section;
      if (!checked(inSection)) continue;
      found.sizes.set(`${where}${run.key}`, {
        section: inSection,
        target: run.target,
        where,
        size: run.size,
      });
    }
  };
  await record(null, null, '');
  const sections = (await page.evaluate(inPage.sections)).map((section) => section.id);
  await visitOverlays(page, sections.filter(checked), OPEN_ACTIONS, errors, async (open) => {
    const where = `${open.label} overlay: `;
    await record(open.overlay.added, open.id, where);
    for (const box of await page.evaluate(inPage.overflow, { sections: [], overlay: true })) {
      if (!box.offScreen) continue;
      found.offScreen.push({
        section: open.id,
        target: box.target,
        message: `${where}${box.message}`,
      });
    }
  });
  return found;
}

/**
 * Larger text (WCAG 1.4.4): each page `open(visit)` gives, one as it is and one with the root font
 * size doubled, with what the doubling broke. Returns `{ problems, runs }`.
 */
async function textSizeProblems(open, checked, errors) {
  const [usual, large] = [[], [TEXT_SIZE_CSS]];
  const measured = [];
  for (const styles of [usual, large]) {
    await open(async (page) => {
      for (const content of styles) await page.addStyleTag({ content });
      measured.push(await measureText(page, checked, errors));
    });
  }
  const [before, after] = measured;
  const known = new Set(before.items.map((item) => item.key));
  const problems = after.items
    .filter((item) => !known.has(item.key))
    .map((item) => ({ ...item, message: `at 200% text: ${item.message}` }));
  for (const [key, run] of after.sizes) {
    const size = before.sizes.get(key)?.size;
    // What only one of the two pages shows, such as other page numbers, has nothing to double.
    if (size === undefined || Math.abs(run.size / size - 2) < 0.02) continue;
    problems.push({
      section: run.section,
      target: run.target,
      message: `${run.where}${run.target} is ${size}px and ${run.size}px at 200% text, not doubled`,
    });
  }
  problems.push(
    ...after.offScreen.map((box) => ({ ...box, message: `at 200% text: ${box.message}` }))
  );
  return { problems, runs: after.runs };
}

export async function checkTextSize(browser, baseUrl, checked) {
  const errors = [];
  const planted = await textSizeProblems(
    async (visit) => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      try {
        const page = await context.newPage();
        await page.setContent(TEXT_SIZE_FIXTURE);
        await page.evaluate(inPage.installDescribe);
        await visit(page);
      } finally {
        await context.close();
      }
    },
    () => true,
    errors
  );
  const messages = planted.problems.map((problem) => problem.message).join('\n');
  if (!messages.includes('not doubled')) errors.push('a size in pixels went unnoticed');
  if (!messages.includes('text "Row of 36px" in div[role=gridcell]')) {
    errors.push('a row height in pixels went unnoticed');
  }
  if (!messages.includes('partly off screen')) errors.push('a cut overlay went unnoticed');
  const { problems, runs } = await textSizeProblems(
    (visit) => withLayoutPage(browser, baseUrl, {}, visit),
    checked,
    errors
  );
  return { errors, problems, summary: `${runs} text run(s) on the page and in overlays at 200%` };
}

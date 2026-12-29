// scripts/lib/gallery/layout.mjs: three checks of check:gallery that measure boxes.
//   - target-size: every visible, enabled interactive element on the page and in each open
//     overlay must measure at least 24 by 24 CSS px, or have a `<label>` that does (WCAG 2.5.8),
//     at the default density and at `data-density="compact"`.
//   - touch-target: with a coarse pointer each of them is 44 CSS px high, or has a `<label>` that
//     is, or a 44px circle on its centre meets no other target; and at 320 CSS px nothing is wider
//     than the screen. This is the library's own rule. WCAG asks for 44 by 44 at AAA (2.5.5).
//   - text-spacing: WCAG 1.4.12's line, letter, word and paragraph spacing is applied over the
//     page's styles, at both densities; no text may be cut off by an `overflow: hidden` or `clip`
//     box, or overlap another element's text, where it was not at the default density before the
//     override. A virtual list or table cell may
//     end its line in an ellipsis; see `textLayout`.
import { MIN_TARGET, PAGE_SECTION } from './config.mjs';
import { inPage } from './in-page.mjs';
import { OPEN_ACTIONS, visitOverlays, withLayoutPage } from './overlays.mjs';

/** The height of a target with a coarse pointer, in CSS px: `--sb-target-min` in tokens.css. */
const TOUCH_TARGET = 44;
/** WCAG 1.4.12's text-spacing values, applied over the page's own styles. */
const TEXT_SPACING_CSS = `*, *::before, *::after {
  line-height: 1.5 !important;
  letter-spacing: 0.12em !important;
  word-spacing: 0.16em !important;
}
p { margin-bottom: 2em !important; }`;
/** What the target-size check measures: everything a pointer can operate. */
const TARGET_SELECTOR = [
  'a[href]',
  'button',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
  ...[
    'button',
    'link',
    'checkbox',
    'radio',
    'switch',
    'tab',
    'slider',
    'option',
    'menuitem',
    'menuitemcheckbox',
    'menuitemradio',
    'combobox',
    'gridcell',
    'treeitem',
  ].map((role) => `[role="${role}"]`),
].join(', ');

/**
 * Target size (WCAG 2.2 SC 2.5.8) and text spacing (SC 1.4.12) on a light-theme page per density,
 * and the size of targets with a coarse pointer.
 *
 * Target size: every visible, enabled interactive element in a checked section must measure at
 * least 24 by 24 CSS px, or have a `<label>` that does. A smaller one is a problem; its `spaced`
 * says whether a 24 CSS px circle on its centre stays clear of every other target and of every
 * other undersized target's circle (the SC's spacing exception), which a `wcag: "spacing"` entry
 * in scripts/gallery-check-exceptions.json needs.
 *
 * Text spacing: the SC's values (line height 1.5, letter spacing 0.12em, word spacing 0.16em,
 * 2em after a paragraph) are applied over every element, and each text run is compared with the
 * page at the default density before that: a run that a `hidden` or `clip` overflow now cuts off,
 * or that now overlaps another element's text, is a problem. A run already cut off or overlapping
 * before is not. At compact density the page is also compared before the values are applied.
 */
export async function checkLayout(browser, baseUrl, checked) {
  const errors = [];
  const targets = [];
  const touch = [];
  const text = [];
  let measured = 0;
  let touched = 0;
  let runs = 0;
  let known;

  for (const density of ['', 'compact ']) {
    const query = density === '' ? '' : '&density=compact';
    await withLayoutPage(browser, baseUrl, { query }, async (page) => {
      measured += await measureTargets(page, checked, errors, {
        min: MIN_TARGET,
        where: density,
        problems: targets,
      });
      const layout = async (where) => {
        const found = await page.evaluate(inPage.textLayout);
        const items = [...found.clipped, ...found.overlaps];
        known ??= new Set(items.map((item) => item.key));
        for (const item of items) {
          if (known.has(item.key) || !checked(item.section)) continue;
          text.push({
            section: item.section,
            target: item.target,
            message: `${where}${item.message}`,
          });
        }
        runs += found.runs;
      };
      await layout(density);
      await page.addStyleTag({ content: TEXT_SPACING_CSS });
      await page.evaluate(
        // oxlint-disable-next-line no-undef -- runs inside the page
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      );
      await layout(`${density}with text spacing: `);
    });
  }

  for (const [width, height] of [
    [390, 844],
    [320, 844],
  ]) {
    const where = `${width}px wide: `;
    const viewport = { width, height };
    await withLayoutPage(browser, baseUrl, { hasTouch: true, viewport }, async (page, sections) => {
      touched += await measureTargets(page, checked, errors, {
        min: TOUCH_TARGET,
        where,
        problems: touch,
        coarse: true,
      });
      for (const found of await page.evaluate(inPage.overflow, { sections, overlay: false })) {
        errors.push(`${where}${found.message}`);
      }
    });
  }

  return {
    'target-size': {
      errors,
      problems: targets,
      summary: `${measured} target(s) on the page and in overlays, at two densities, measured against ${MIN_TARGET}x${MIN_TARGET} CSS px`,
    },
    'touch-target': {
      errors: [],
      problems: touch,
      summary: `${touched} target(s) on the page and in overlays, at two widths with a coarse pointer, measured against ${TOUCH_TARGET} CSS px`,
    },
    'text-spacing': {
      errors: [],
      problems: text,
      summary: `${runs} text run(s) at two densities, before and with WCAG 1.4.12 spacing`,
    },
  };
}

/**
 * Pushes every target of `page` under `min` CSS px to `problems`, also those inside each overlay,
 * measured while it is open, with the rest of the page for the spacing test. Their section is the
 * trigger's. With `coarse` only the height counts, and a target with `min` of room is no problem.
 * Returns how many targets it measured.
 */
async function measureTargets(page, checked, errors, { min, where, problems, coarse = false }) {
  const measure = async (within, section, label) => {
    const found = await page.evaluate(inPage.undersizedTargets, {
      selector: TARGET_SELECTOR,
      min,
      within,
      heightOnly: coarse,
    });
    for (const target of found.undersized) {
      const inSection = section ?? target.section;
      if (!checked(inSection) || (coarse && target.spaced)) continue;
      problems.push({
        section: inSection ?? PAGE_SECTION,
        target: target.label,
        spaced: target.spaced,
        message:
          `${where}${label}${target.label} is ${target.width}x${target.height} CSS px, under ` +
          (coarse ? `${min} high` : `${min}x${min}`) +
          (target.spaced ? '' : `, and its ${min}px circle meets another target`),
      });
    }
    return found.count;
  };
  let count = await measure(null, null, '');
  const sections = (await page.evaluate(inPage.sections)).map((section) => section.id);
  await visitOverlays(page, sections.filter(checked), OPEN_ACTIONS, errors, async (open) => {
    count += await measure(open.overlay.added, open.id, `${open.label} overlay: `);
  });
  return count;
}

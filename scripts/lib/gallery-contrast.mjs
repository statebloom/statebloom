// gallery-contrast.mjs: the contrast of the marks that show a control or its state, for check:gallery
// (scripts/check-gallery.mjs, in every theme) and for the review probe (scripts/conformance/probe.mjs).
//
// WCAG 1.4.11 asks for 3:1 between the visual information needed to identify a control or its state
// and the colour next to it. axe has no rule for it. This measures computed colours, composited over
// the element's ancestors, for the marks MARKS lists. It draws no picture, so what covers an element
// from outside its ancestors, and opacity, are not seen; no mark here has either.

/** The ratio SC 1.4.11 asks for. */
export const NON_TEXT_CONTRAST = 3;

/**
 * What is measured. `on` selects the elements, `what` names the mark in a failure, and `parts` says
 * which of the element's own paint can be the mark; the strongest one counts:
 *   - `fill`: its background against what is around it;
 *   - `outline`: its outline against what is around it;
 *   - `frame`: its border, or that of a box around it inside the same component (a field with an
 *     icon or a unit beside it has its border there), against what is around that box;
 *   - `line`: the border of its `::before`, against the element's own background.
 * `hover` measures the element a second time with the pointer on it, where its colours differ.
 */
export const MARKS = [
  {
    what: 'the highlight of the active row',
    on: '[data-highlighted]:not([data-menubar-item]), sb-command [role="gridcell"][aria-selected="true"]',
    parts: ['fill', 'outline'],
  },
  {
    what: 'the edge of the field',
    on: ':is(sb-input, sb-textarea, sb-combobox, sb-command) :is(input:not([type="hidden"]), textarea):enabled, sb-select-trigger:not([aria-disabled="true"])',
    parts: ['fill', 'frame'],
  },
  {
    what: 'the line of the separator',
    on: '[data-resizable-handle]',
    parts: ['line'],
    hover: true,
  },
];

/* oxlint-disable no-undef -- these callbacks run inside the page */
const inPage = {
  /** Colour arithmetic for functions in the page, as `window.__contrast`. */
  install: () => {
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    /** Any CSS colour as sRGB: `[r, g, b, alpha]`, the alpha from 0 to 1. */
    const rgba = (colour) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = colour;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const over = ([r, g, b, a], [x, y, z]) => [
      r * a + x * (1 - a),
      g * a + y * (1 - a),
      b * a + z * (1 - a),
      1,
    ];
    /** The background of `el`, over those of its ancestors. */
    const behind = (el) => {
      const layers = [];
      for (let at = el; at; at = at.parentElement)
        layers.push(rgba(getComputedStyle(at).backgroundColor));
      return layers.reduceRight((below, layer) => over(layer, below), [255, 255, 255, 1]);
    };
    const luminance = (colour) => {
      const [r, g, b] = colour.map((part) => {
        const value = part / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a, b) => {
      const [high, low] = [luminance(a), luminance(b)].toSorted((x, y) => y - x);
      return (high + 0.05) / (low + 0.05);
    };
    window.__contrast = { behind, over, ratio, rgba };
  },
  measure: ({ marks, roots, hovered }) => {
    const { behind, over, ratio, rgba } = window.__contrast;
    for (const animation of document.getAnimations()) {
      if (animation.transitionProperty !== undefined) animation.finish();
    }
    /** The strongest of `sides` (`[colour, width, style]`) against `next`; 1 with none drawn. */
    const strongest = (sides, next) =>
      Math.max(
        1,
        ...sides
          .filter(([, width, style]) => Number.parseFloat(width) > 0 && style !== 'none')
          .map(([colour]) => ratio(over(rgba(colour), next), next))
      );
    const sidesOf = (style) =>
      ['Top', 'Right', 'Bottom', 'Left'].map((side) => [
        style[`border${side}Color`],
        style[`border${side}Width`],
        style[`border${side}Style`],
      ]);
    const PARTS = {
      fill: (el) => ratio(behind(el), behind(el.parentElement)),
      frame: (el) => {
        const ratios = [];
        for (let at = el; at === el || !at.localName.includes('-'); at = at.parentElement)
          ratios.push(strongest(sidesOf(getComputedStyle(at)), behind(at.parentElement)));
        return Math.max(...ratios);
      },
      line: (el) => strongest(sidesOf(getComputedStyle(el, '::before')), behind(el)),
      outline: (el) => {
        const { outlineColor, outlineStyle, outlineWidth } = getComputedStyle(el);
        return strongest([[outlineColor, outlineWidth, outlineStyle]], behind(el.parentElement));
      },
    };
    const elements = roots.flatMap((css) => [...document.querySelectorAll(css)]);
    return marks.flatMap(({ on, parts, what }, mark) =>
      [...new Set(elements.flatMap((root) => [...root.querySelectorAll(on)]))]
        .filter((el) => el.checkVisibility() && (!hovered || el.matches(':hover')))
        .map((el) => ({
          mark,
          name: (el.getAttribute('aria-label') ?? el.textContent)
            .trim()
            .replaceAll(/\s+/g, ' ')
            .slice(0, 40),
          ratio: Math.max(...parts.map((part) => PARTS[part](el))),
          role: el.getAttribute('role') ?? el.localName,
          section: el.closest('section[id]')?.id ?? null,
          what: hovered ? `${what}, under the pointer,` : what,
        }))
    );
  },
};
/* oxlint-enable no-undef */

/** Puts the colour arithmetic on `page`, for {@link markContrasts} and as `window.__contrast`. */
export const installContrast = (page) => page.evaluate(inPage.install);

/**
 * The contrast of every visible mark inside `roots` (CSS selectors) on a page that has
 * {@link installContrast}, as `{ section, role, name, what, ratio }`.
 */
export async function markContrasts(page, roots) {
  const found = await page.evaluate(inPage.measure, { hovered: false, marks: MARKS, roots });
  for (const { hover, on } of MARKS) {
    if (!hover) continue;
    for (const root of roots) {
      for (const el of await page.locator(root).locator(on).all()) {
        if (!(await el.isVisible())) continue;
        await el.hover();
        found.push(
          ...(await page.evaluate(inPage.measure, {
            hovered: true,
            marks: MARKS.filter((mark) => mark.hover),
            roots: [root],
          }))
        );
      }
    }
    await page.mouse.move(0, 0);
  }
  return found;
}

/** One message per mark of `contrasts` under {@link NON_TEXT_CONTRAST}, with its section. */
export const contrastProblems = (contrasts) =>
  contrasts
    .filter(({ ratio }) => ratio < NON_TEXT_CONTRAST)
    .map(({ name, ratio, role, section, what }) => ({
      message: `${role} "${name}": ${what} is ${ratio.toFixed(2)}:1 against the colour next to it (needs ${NON_TEXT_CONTRAST}:1, WCAG 1.4.11)`,
      section,
    }));

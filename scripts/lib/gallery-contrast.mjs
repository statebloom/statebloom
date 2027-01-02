// gallery-contrast.mjs: the contrast of the marks that show a control or its state, for check:gallery
// (scripts/check-gallery.mjs, in every theme) and for the review probe (scripts/conformance/probe.mjs).
// With forced colors it measures FORCED_MARKS instead (the `forced-colors-shape` check).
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
 *   - `line`: the border of its `::before`, against the element's own background;
 *   - `edge`: its border against what is around it;
 *   - `overlay`: the border of a `::before` laid over the whole element, against what is around it;
 *   - `arrow`: the border of its `::after`, against the element's own background;
 *   - `graphic`: the fill or stroke of a shape in the SVG, against what is around it.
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
  {
    what: 'the dots of the handle',
    on: '[data-reorder-list-handle]',
    parts: ['line'],
  },
];

const ENABLED = ':not(:disabled, [aria-disabled="true"], [aria-disabled="true"] *, :disabled *)';
const FIELD = ':is(input:not([type="hidden"]), textarea)';

/**
 * What must stay visible with forced colors, which replace every background, border and text colour
 * and remove every shadow. `drawn` measures only an element whose mark has 3:1 with the theme's own
 * colours: a button that is only text there (a ghost button, a link) may stay only text, but a filled
 * one must keep a shape. A tab is one label in a strip: only its selected state needs a shape, and the
 * `forced-colors-state` check has that. Disabled controls are left out, as SC 1.4.11 leaves them out.
 */
const FORCED_MARKS = [
  {
    what: 'the shape of the control',
    on: `:is(button, select, ${[
      'button',
      'checkbox',
      'combobox',
      'gridcell',
      'menuitem',
      'option',
      'radio',
      'slider',
      'switch',
    ]
      .map((role) => `[role="${role}"]`)
      .join(', ')}):not(input, [role="tab"])${ENABLED}, sb-otp-input [aria-hidden="true"] > *`,
    // Not its outline: that is the focus indicator.
    parts: ['fill', 'edge', 'overlay'],
    drawn: true,
  },
  {
    what: 'the edge of the field',
    on: `:is(sb-input, sb-textarea, sb-combobox, sb-command, sb-date-picker, sb-declarative-form, sb-number-input) ${FIELD}${ENABLED}`,
    parts: ['fill', 'frame'],
  },
  {
    what: 'the edge of the popup',
    // The `<dialog>` of a drawer that can be swiped is a transparent box around what the user sees.
    on: 'dialog[open]:not(:has(> * > * > [data-dialog-surface])), [data-dialog-surface], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tooltip"], [data-testid="toast"]',
    parts: ['edge', 'outline'],
  },
  {
    what: 'the arrow or frame drawn on it',
    on: `:is(button, [role="button"], [role="combobox"])${ENABLED}`,
    parts: ['arrow'],
    drawn: true,
  },
  { what: 'the line of the separator', on: '[data-resizable-handle]', parts: ['line'] },
  { what: 'the dots of the handle', on: '[data-reorder-list-handle]', parts: ['line'] },
  { what: 'the graphic', on: `svg${ENABLED}`, parts: ['graphic'] },
];

/* oxlint-disable no-undef -- these callbacks run inside the page */
const inPage = {
  /** Colour arithmetic for functions in the page, as `window.__contrast`. */
  install: () => {
    const context = /** @type {CanvasRenderingContext2D} */ (
      document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    );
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
  /**
   * Shows the page as it is without forced colors while they stay on, or ends that: author colours
   * are kept and no `forced-colors` media rule applies.
   */
  authorColours: (on) => {
    if (window.__contrast.author === undefined) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('*, *::before, *::after { forced-color-adjust: none !important; }');
      const mediaOf = (rules) =>
        [...rules].flatMap((rule) => [
          ...(rule.media?.mediaText.includes('forced-colors') ? [rule.media] : []),
          ...mediaOf(rule.cssRules ?? []),
        ]);
      const media = [...document.styleSheets, ...document.adoptedStyleSheets]
        .flatMap(({ cssRules }) => mediaOf(cssRules))
        .map((list) => ({ list, text: list.mediaText }));
      document.adoptedStyleSheets.push(sheet);
      window.__contrast.author = { media, sheet };
    }
    const { media, sheet } = window.__contrast.author;
    sheet.disabled = !on;
    for (const { list, text } of media) list.mediaText = on ? 'not all' : text;
  },
  /**
   * `keepFrom` remembers the elements that reach this ratio; a later call measures `drawn` marks on
   * them only. `highlight` is the ratio to give the system colour `Highlight`: the user's palette
   * decides how far it stands out (2.94:1 on white in Firefox's emulation), not the component.
   */
  measure: ({ marks, roots, hovered, keepFrom, highlight }) => {
    const { behind, over, ratio, rgba } = window.__contrast;
    let chosen;
    if (highlight !== undefined) {
      const probe = document.createElement('div');
      probe.style.color = 'Highlight';
      document.body.append(probe);
      chosen = getComputedStyle(probe).color;
      probe.remove();
    }
    for (const animation of document.getAnimations()) {
      if (animation.transitionProperty !== undefined) animation.finish();
    }
    /** The strongest of `sides` (`[colour, width, style]`) against `next`; 1 with none drawn. */
    const strongest = (sides, next) =>
      Math.max(
        1,
        ...sides
          .filter(([, width, style]) => Number.parseFloat(width) > 0 && style !== 'none')
          .map(([colour]) =>
            colour === chosen ? highlight : ratio(over(rgba(colour), next), next)
          )
      );
    const sidesOf = (style) =>
      ['Top', 'Right', 'Bottom', 'Left'].map((side) => [
        style[`border${side}Color`],
        style[`border${side}Width`],
        style[`border${side}Style`],
      ]);
    const PARTS = {
      arrow: (el) => strongest(sidesOf(getComputedStyle(el, '::after')), behind(el)),
      edge: (el) => strongest(sidesOf(getComputedStyle(el)), behind(el.parentElement)),
      fill: (el) =>
        getComputedStyle(el).backgroundColor === chosen
          ? highlight
          : ratio(behind(el), behind(el.parentElement)),
      frame: (el) => {
        const ratios = [];
        for (let at = el; at === el || !at.localName.includes('-'); at = at.parentElement)
          ratios.push(strongest(sidesOf(getComputedStyle(at)), behind(at.parentElement)));
        return Math.max(...ratios);
      },
      graphic: (el) =>
        strongest(
          [...el.querySelectorAll('circle, ellipse, line, path, polygon, polyline, rect, text')]
            .map((shape) => getComputedStyle(shape))
            .flatMap(({ fill, stroke, strokeWidth }) => [
              [fill, '1', fill],
              [stroke, strokeWidth, stroke],
            ]),
          behind(el.parentElement)
        ),
      line: (el) => strongest(sidesOf(getComputedStyle(el, '::before')), behind(el)),
      overlay: (el) => {
        const style = getComputedStyle(el, '::before');
        const covers =
          style.content !== 'none' &&
          style.position === 'absolute' &&
          [style.top, style.right, style.bottom, style.left].every((inset) => inset === '0px');
        return covers ? strongest(sidesOf(style), behind(el.parentElement)) : 1;
      },
      outline: (el) => {
        const { outlineColor, outlineStyle, outlineWidth } = getComputedStyle(el);
        return strongest([[outlineColor, outlineWidth, outlineStyle]], behind(el.parentElement));
      },
    };
    const elements = roots.flatMap((css) => [...document.querySelectorAll(css)]);
    const matching = (root, on) => [
      ...(root.matches(on) ? [root] : []),
      ...root.querySelectorAll(on),
    ];
    if (keepFrom !== undefined) window.__contrast.drawn = marks.map(() => new Set());
    return marks.flatMap(({ drawn, on, parts, what }, mark) =>
      [...new Set(elements.flatMap((root) => matching(root, on)))]
        .filter((el) => el.checkVisibility() && (!hovered || el.matches(':hover')))
        .filter((el) => !drawn || keepFrom !== undefined || window.__contrast.drawn[mark].has(el))
        .map((el) => {
          const ratio = Math.max(...parts.map((part) => PARTS[part](el)));
          if (keepFrom !== undefined && ratio >= keepFrom) window.__contrast.drawn[mark].add(el);
          return {
            mark,
            name: (el.getAttribute('aria-label') ?? el.textContent)
              .trim()
              .replaceAll(/\s+/g, ' ')
              .slice(0, 40),
            ratio,
            role: el.getAttribute('role') ?? el.localName,
            section: el.closest('section[id]')?.id ?? null,
            what: hovered ? `${what}, under the pointer,` : what,
          };
        })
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

/**
 * The contrast of every FORCED_MARKS mark inside `roots`, on a page with forced colors emulated and
 * {@link installContrast}: with a light system palette, and with a dark one, which only Chromium
 * emulates (the other engines give the light one twice). The page's own theme stays the light one,
 * so a colour that an SVG brings with it is measured on both.
 */
export async function forcedMarkContrasts(page, roots) {
  const measure = (options) =>
    page.evaluate(inPage.measure, { hovered: false, marks: FORCED_MARKS, roots, ...options });
  const highlight = NON_TEXT_CONTRAST;
  // Not `emulateMedia({ forcedColors: 'none' })`: Firefox does not change a page that is open.
  await page.evaluate(inPage.authorColours, true);
  await measure({ keepFrom: NON_TEXT_CONTRAST });
  await page.evaluate(inPage.authorColours, false);
  await page.emulateMedia({ colorScheme: 'dark' });
  const dark = await measure({ highlight });
  await page.emulateMedia({ colorScheme: 'light' });
  const light = await measure({ highlight });
  return light.map((mark, index) => {
    const other = dark[index];
    return other.ratio < mark.ratio ? { ...other, what: `${mark.what}, in a dark palette,` } : mark;
  });
}

/** One message per mark of `contrasts` under {@link NON_TEXT_CONTRAST}, with its section. */
export const contrastProblems = (contrasts) =>
  contrasts
    .filter(({ ratio }) => ratio < NON_TEXT_CONTRAST)
    .map(({ name, ratio, role, section, what }) => ({
      message: `${role} "${name}": ${what} is ${ratio.toFixed(2)}:1 against the colour next to it (needs ${NON_TEXT_CONTRAST}:1, WCAG 1.4.11)`,
      section,
      target: `${role} "${name}"`,
    }));

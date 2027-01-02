// scripts/lib/gallery/in-page.mjs: the functions that the checks of check:gallery run inside the page. Playwright sends the source
// of one function at a time, so none may use anything outside itself.

/** In-page helpers, serialized by Playwright; `document` and `getComputedStyle` are browser globals. */
/* oxlint-disable no-undef -- these callbacks run inside the page */
export const inPage = {
  theme: () => {
    const style = getComputedStyle(document.documentElement);
    return {
      dataTheme: document.documentElement.dataset.theme,
      appBg: style.getPropertyValue('--sb-app-bg').trim(),
      colorScheme: style.colorScheme,
      pageBg: getComputedStyle(document.documentElement).backgroundColor,
    };
  },
  sections: () =>
    [...document.querySelectorAll('section[data-testid^="gallery.section."]')].map((section) => {
      const demo = section.querySelector('.gallery-demo');
      return {
        id: section.id,
        failed: section.querySelector('.gallery-error') !== null,
        empty: !demo || demo.children.length === 0,
      };
    }),
  /** Visible overlay-like elements, remembered so a later call can tell which is new. */
  rememberOverlays: (selector) => {
    window.__galleryBefore = new Set(
      [...document.querySelectorAll(selector)].filter((el) => el.checkVisibility())
    );
  },
  /** The first visible overlay-like element that was not there before; kept in `__galleryOverlay`
   * for the close step. */
  findNewOverlay: (selector) => {
    const found = [...document.querySelectorAll(selector)].find(
      (el) => el.checkVisibility() && !window.__galleryBefore.has(el)
    );
    window.__galleryOverlay = found ?? null;
    return found !== undefined;
  },
  /** Whether the open overlay is a menu or a list, where an arrow key moves a highlight. */
  arrowsMove: () => window.__galleryOverlay.matches('[role="menu"], [role="listbox"]'),
  overlayGone: () => {
    const el = window.__galleryOverlay;
    return !el || !el.isConnected || !el.checkVisibility();
  },
  /**
   * CSS selectors for what the overlay added, wherever it sits in the document (inside its section,
   * appended to <body>, in the top layer): `primary` selects `__galleryOverlay`, and `added` every
   * visible overlay-like element that was not there before (outermost only), `__galleryOverlay`
   * included.
   */
  overlaySelectors: (selector) => {
    const path = (el) => {
      const parts = [];
      for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
        if (node.id) {
          parts.unshift(`#${CSS.escape(node.id)}`);
          break;
        }
        const siblings = node.parentElement ? [...node.parentElement.children] : [node];
        parts.unshift(`${node.localName}:nth-child(${siblings.indexOf(node) + 1})`);
      }
      return parts.join(' > ');
    };
    const primary = window.__galleryOverlay;
    const fresh = [...document.querySelectorAll(selector)].filter(
      (el) => el.checkVisibility() && !window.__galleryBefore.has(el)
    );
    const added = [...new Set([primary, ...fresh])];
    const outermost = added.filter((el) => !added.some((o) => o !== el && o.contains(el)));
    window.__galleryAdded = outermost;
    return { primary: path(primary), added: outermost.map(path) };
  },
  /**
   * The visible `data-gallery-open` triggers inside the open overlay: their names. They count as
   * seen, for `unseenTriggers`.
   */
  nestedTriggers: () => {
    window.__gallerySeen ??= new WeakSet();
    return window.__galleryNested().map((el) => {
      window.__gallerySeen.add(el);
      return (el.getAttribute('aria-label') ?? el.textContent).trim().slice(0, 40);
    });
  },
  /** Trigger `index` of `nestedTriggers`; the overlay it sits in becomes `__galleryParent`. */
  enterNested: (index) => {
    window.__galleryParent = window.__galleryOverlay;
    return window.__galleryNested()[index];
  },
  parentOpen: () => window.__galleryParent.isConnected && window.__galleryParent.checkVisibility(),
  /** Makes the overlay a nested one was opened from the open overlay again. */
  leaveNested: () => {
    window.__galleryOverlay = window.__galleryParent;
  },
  /** Whether a modal dialog, if one is open, and an opened menu have been given the focus. */
  focusPlaced: () => {
    const overlay = window.__galleryOverlay;
    if (overlay?.getAttribute('role') === 'menu' && !overlay.contains(document.activeElement)) {
      return false;
    }
    return (
      document.querySelector('dialog:modal') === null || document.activeElement !== document.body
    );
  },
  /** Hidden `data-gallery-open` triggers of `sections` that no opened overlay showed. */
  unseenTriggers: (sections) =>
    sections.flatMap((id) =>
      [
        .../** @type {HTMLElement} */ (document.getElementById(id)).querySelectorAll(
          '[data-gallery-open]'
        ),
      ]
        .filter((el) => !el.checkVisibility() && !window.__gallerySeen?.has(el))
        .map((el) => `${id}: "${el.textContent.trim().slice(0, 40)}"`)
    ),
  /**
   * Visible, enabled controls inside `roots` (selectors) that say they open a popup and carry no
   * `data-gallery-open`, so no check would open it. A command palette's field is left out: its rows
   * are always shown. So are the handles of a reorder list: they share one menu, and the demo marks one. Those of a
   * grid open the same menu, and another row can get the button a demo would mark.
   */
  unmarkedTriggers: (roots) =>
    roots.flatMap((css) =>
      [...(document.querySelector(css)?.querySelectorAll('[aria-haspopup]') ?? [])]
        .filter(
          (el) =>
            !el.matches(
              '[aria-haspopup="false"], [data-gallery-open], :disabled, sb-command *, [data-reorder-list-handle], .sb-reorder *'
            ) &&
            el.getAttribute('aria-disabled') !== 'true' &&
            el.checkVisibility()
        )
        .map((el) => window.__galleryDescribe(el).label)
    ),
  /** The section a violating element sits in, from its axe selector (outermost frame first). */
  sectionOf: (selector) => {
    const el = document.querySelector(selector);
    const section = el?.closest('section[data-testid^="gallery.section."]');
    return section ? section.id : null;
  },
  /**
   * What is wider than the screen: the document, each demo of `sections` (its frame scrolls, so the
   * document does not widen with it) and, with an overlay open (`overlay`), everything it added,
   * which must also lie inside the viewport. A box inside them that scrolls sideways itself, such as
   * a grid, is a finding only in an overlay. Returns `{ section, target, message }` for each.
   */
  overflow: ({ sections, overlay }) => {
    const root = document.documentElement;
    const { clientWidth, clientHeight } = root;
    const found = [];
    const sticksOut = (box) => {
      const { left, right } = box.getBoundingClientRect();
      const inner = left + box.clientLeft;
      const wide = [...box.querySelectorAll('*')].filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && (rect.right > right + 0.5 || rect.left < inner - 0.5);
      });
      const first = wide.find((el) => !wide.some((other) => other !== el && other.contains(el)));
      return first ? `, because of ${window.__galleryDescribe(first).label}` : '';
    };
    const wider = (box) => box.scrollWidth > box.clientWidth;
    if (wider(root)) {
      found.push({
        section: null,
        target: 'document',
        message: `the document scrolls horizontally (${root.scrollWidth} > ${clientWidth})`,
      });
    }
    for (const id of overlay ? [] : sections) {
      const demo = document.querySelector(`section[id="${id}"] .gallery-demo`);
      if (!demo || !wider(demo)) continue;
      found.push({
        section: id,
        target: 'demo',
        message: `the demo is wider than its frame (${demo.scrollWidth} > ${demo.clientWidth})${sticksOut(demo)}`,
      });
    }
    for (const box of overlay ? window.__galleryAdded : []) {
      const { label } = window.__galleryDescribe(box);
      const { left, top, right, bottom } = box.getBoundingClientRect();
      if (left < -0.5 || top < -0.5 || right > clientWidth + 0.5 || bottom > clientHeight + 0.5) {
        const edges = [left, top, right, bottom].map((edge) => Math.round(edge)).join(', ');
        found.push({
          section: null,
          target: label,
          offScreen: true,
          message: `${label} is partly off screen (left, top, right, bottom ${edges} in ${clientWidth}x${clientHeight})`,
        });
      }
      for (const el of [box, ...box.querySelectorAll('*')]) {
        const { overflowX } = getComputedStyle(el);
        if (!wider(el) || (overflowX !== 'auto' && overflowX !== 'scroll')) continue;
        found.push({
          section: null,
          target: label,
          message: `${window.__galleryDescribe(el).label} scrolls sideways (${el.scrollWidth} > ${el.clientWidth})${sticksOut(el)}`,
        });
      }
    }
    return found;
  },
  /**
   * Every visible `sb-switch` control in a gallery section: whether its thumb lies inside its
   * track, and how far the thumb's centre is right of the track's (negative: left of it).
   */
  switchThumbs: () =>
    [...document.querySelectorAll('section[data-testid^="gallery.section."] sb-switch button')]
      .filter((track) => track.checkVisibility())
      .map((track) => {
        const outer = track.getBoundingClientRect();
        const thumb = /** @type {Element} */ (track.firstElementChild).getBoundingClientRect();
        const { section, label } = window.__galleryDescribe(track);
        return {
          section,
          label,
          on: track.getAttribute('aria-checked') === 'true',
          inside:
            thumb.left >= outer.left - 0.5 &&
            thumb.right <= outer.right + 0.5 &&
            thumb.top >= outer.top - 0.5 &&
            thumb.bottom <= outer.bottom + 0.5,
          offset: thumb.left + thumb.width / 2 - (outer.left + outer.width / 2),
        };
      }),
  /**
   * Every visible directional icon. `mirrored` is true when each shape that sits off the viewBox's
   * vertical centre line is drawn on the other side of the icon's box.
   */
  directionalIcons: () =>
    [...document.querySelectorAll('svg[data-icon-directional]')]
      .filter((icon) => icon.checkVisibility())
      .map((icon) => {
        const box = icon.getBoundingClientRect();
        const view = /** @type {any} */ (icon).viewBox.baseVal;
        const sides = [...icon.querySelectorAll('g > *')].flatMap((shape) => {
          const drawn = /** @type {any} */ (shape).getBBox();
          const authored = drawn.x + drawn.width / 2 - (view.x + view.width / 2);
          if (Math.abs(authored) < 0.5) return [];
          const rect = shape.getBoundingClientRect();
          return [authored * (rect.left + rect.width / 2 - (box.left + box.width / 2))];
        });
        const { section, label } = window.__galleryDescribe(icon.closest('button, a') ?? icon);
        return { section, label, mirrored: sides.length > 0 && sides.every((side) => side < 0) };
      }),
  /** The toast stack's gaps to the viewport's left and right edges, or null with no toast shown. */
  toastStack: () => {
    const stack = document.querySelector('sb-toaster [role="region"]');
    if (!stack?.querySelector('[data-testid="toast"]')) return null;
    const rect = stack.getBoundingClientRect();
    return { left: rect.left, right: document.documentElement.clientWidth - rect.right };
  },
  /** The rectangle of the focused element and the viewport's size. */
  focusedRect: () => {
    const { left, top, right, bottom } = /** @type {Element} */ (
      document.activeElement
    ).getBoundingClientRect();
    const { clientWidth, clientHeight } = document.documentElement;
    return { left, top, right, bottom, clientWidth, clientHeight };
  },
  /**
   * Installs `window.__galleryDescribe(el)`, which returns `{ section, label, path }`: the id of
   * the gallery section around `el` (null outside one), a readable label (`tag#id[role=…] "name"`)
   * and a CSS path that selects `el` (from the nearest ancestor with an id).
   */
  installDescribe: () => {
    window.__galleryNested = () =>
      window.__galleryAdded.flatMap((root) =>
        [...root.querySelectorAll('[data-gallery-open]')].filter((el) => el.checkVisibility())
      );
    const path = (el) => {
      const parts = [];
      for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
        if (node.id) {
          parts.unshift(`#${CSS.escape(node.id)}`);
          break;
        }
        const siblings = node.parentElement ? [...node.parentElement.children] : [node];
        parts.unshift(`${node.localName}:nth-child(${siblings.indexOf(node) + 1})`);
      }
      return parts.join(' > ');
    };
    window.__galleryDescribe = (el) => {
      const role = el.getAttribute('role');
      const name = (el.getAttribute('aria-label') ?? el.textContent ?? '')
        .trim()
        .replaceAll(/\s+/g, ' ');
      return {
        section: el.closest('section[data-testid^="gallery.section."]')?.id ?? null,
        label: `${el.localName}${el.id ? `#${el.id}` : ''}${role ? `[role=${role}]` : ''} "${name.slice(0, 40)}"`,
        path: path(el),
      };
    };
  },
  /**
   * Every visible, enabled element matching `selector` in a gallery section (or, when `within`
   * lists selectors, inside those elements) that is smaller than `min` CSS px in either dimension
   * and has no `<label>` of at least `min` by `min`. `spaced` applies SC 2.5.8's spacing test: a
   * circle of diameter `min` centred on the element meets no other target (its box or its labels'
   * boxes) and no other undersized target's circle. `section` is null outside a section. With
   * `heightOnly` the width does not count.
   */
  undersizedTargets: ({ selector, min, within, heightOnly = false }) => {
    const roots = (within ?? []).map((css) => document.querySelector(css)).filter(Boolean);
    const candidates = new Set([
      ...document.querySelectorAll(`section[data-testid^="gallery.section."] :is(${selector})`),
      ...roots.flatMap((root) => [
        ...(root.matches(selector) ? [root] : []),
        ...root.querySelectorAll(selector),
      ]),
    ]);
    const targets = [...candidates].filter(
      (el) => !el.matches(':disabled') && el.checkVisibility({ visibilityProperty: true })
    );
    const reported = (el) => within === null || roots.some((root) => root.contains(el));
    const boxes = targets.map((el) => el.getBoundingClientRect());
    const areas = targets.map((el, i) => [
      boxes[i],
      ...[...(el.labels ?? [])].map((label) => label.getBoundingClientRect()),
    ]);
    const fits = (box) => (heightOnly || box.width >= min - 0.01) && box.height >= min - 0.01;
    const centre = (box) => [box.left + box.width / 2, box.top + box.height / 2];
    const undersized = [];
    targets.forEach((el, i) => {
      const box = boxes[i];
      if (!reported(el) || box.width === 0 || box.height === 0 || areas[i].some(fits)) return;
      const [cx, cy] = centre(box);
      const spaced = targets.every((other, j) => {
        if (j === i || other.contains(el) || el.contains(other)) return true;
        const clear = areas[j].every((area) => {
          if (area.width === 0 || area.height === 0) return true;
          const dx = Math.max(area.left - cx, 0, cx - area.right);
          const dy = Math.max(area.top - cy, 0, cy - area.bottom);
          return Math.hypot(dx, dy) >= min / 2;
        });
        if (!clear) return false;
        if (areas[j].some(fits)) return true;
        const [ox, oy] = centre(boxes[j]);
        return Math.hypot(ox - cx, oy - cy) >= min;
      });
      const { section, label } = window.__galleryDescribe(el);
      undersized.push({
        section,
        label,
        width: Math.round(box.width * 10) / 10,
        height: Math.round(box.height * 10) / 10,
        spaced,
      });
    });
    return { count: targets.filter(reported).length, undersized };
  },
  /**
   * Every visible text run (a non-blank text node) in the gallery sections, checked two ways.
   * `clipped`: an ancestor up to the section whose `overflow` is `hidden` or `clip` cuts part of
   * the run off. `overlaps`: the runs of two different elements in one section intersect by more
   * than 1 CSS px each way. A virtual list or table cell keeps its text on one line and ends it in an
   * ellipsis, so a run in one counts only as far as its cell reaches:
   * being cut at the cell's inline end is not `clipped`, while being cut off above or below is, as is
   * any text cut by an ellipsis elsewhere. Each item has a `key` that is the same on a second call for the same
   * finding, so a caller can compare two layouts of one page. What is scrolled out of a box that
   * scrolls, such as a list's rows below its edge, is not visible and does not count.
   *
   * With `roots` (selectors) it measures those elements in place of the sections, and their items
   * name no section. `sizes` has each run's computed font size, under a `key` of the same kind.
   */
  textLayout: (roots) => {
    const clipped = [];
    const overlaps = [];
    const sizes = [];
    let runs = 0;
    const truncates = (cell) => {
      const { overflowX, textOverflow, whiteSpace } = getComputedStyle(cell);
      return overflowX === 'hidden' && textOverflow === 'ellipsis' && whiteSpace === 'nowrap';
    };
    const withinInline = ({ left, right, top, bottom }, cell) => {
      const box = cell.getBoundingClientRect();
      const start = box.left + cell.clientLeft;
      return {
        left: Math.max(left, start),
        right: Math.min(right, start + cell.clientWidth),
        top,
        bottom,
      };
    };
    /** The parts of `rects`, the text of `el`, that no scrolling box up to `section` has out of view. */
    const inView = (rects, el, section) => {
      let shown = rects;
      for (let box = el; box !== section.parentElement; box = box.parentElement) {
        const style = getComputedStyle(box);
        const scrolls = (overflow) => overflow === 'auto' || overflow === 'scroll';
        if (!scrolls(style.overflowX) && !scrolls(style.overflowY)) continue;
        const outer = box.getBoundingClientRect();
        const left = outer.left + box.clientLeft;
        const top = outer.top + box.clientTop;
        shown = shown.map((r) => ({
          left: Math.max(r.left, left),
          right: Math.min(r.right, left + box.clientWidth),
          top: Math.max(r.top, top),
          bottom: Math.min(r.bottom, top + box.clientHeight),
        }));
      }
      return shown.filter((r) => r.right > r.left && r.bottom > r.top);
    };
    const boxes = roots
      ? roots.flatMap((css) => [...document.querySelectorAll(css)])
      : document.querySelectorAll('section[data-testid^="gallery.section."]');
    for (const section of boxes) {
      const id = roots ? null : section.id;
      const inSection = [];
      const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const el = /** @type {HTMLElement} */ (node.parentElement);
        if (
          !(/** @type {Text} */ (node).data.trim()) ||
          !el?.checkVisibility({ visibilityProperty: true })
        )
          continue;
        // `checkVisibility()` is true for an element whose own content is skipped (a collapsed
        // accordion panel is `hidden="until-found"`, `content-visibility: hidden`).
        if (el.closest('[hidden]')) continue;
        // Visually hidden text (`sr-only`: an absolute 1px box clipped to nothing) is there for
        // assistive technology and is never seen, so it can neither be cut off nor overlap anything.
        // Under 2px rather than 1px: inside a rotating spinner the 1px box's bounding box is 1.41px.
        let hiddenBox = false;
        for (
          let box = el;
          box && box !== section.parentElement;
          box = /** @type {HTMLElement} */ (box.parentElement)
        ) {
          const style = getComputedStyle(box);
          if (
            style.position !== 'absolute' ||
            (style.clipPath === 'none' && style.clip === 'auto')
          ) {
            continue;
          }
          const size = box.getBoundingClientRect();
          if (size.width < 2 && size.height < 2) {
            hiddenBox = true;
            break;
          }
        }
        if (hiddenBox) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const cell = el.closest(
          '[data-virtual-list] :is([role="gridcell"], [role="columnheader"])'
        );
        const laidOut = [...range.getClientRects()]
          .filter((r) => r.width > 0 && r.height > 0)
          .map((r) => (cell && truncates(cell) ? withinInline(r, cell) : r));
        const rects = inView(laidOut, el, section);
        if (rects.length === 0) continue;
        runs += 1;
        const text = /** @type {Text} */ (node).data.trim().replaceAll(/\s+/g, ' ').slice(0, 40);
        const described = window.__galleryDescribe(el);
        const run = { el, rects, text, ...described };
        inSection.push(run);
        sizes.push({
          key: `${run.path} ${text}`,
          section: id,
          target: `${run.label} "${text}"`,
          size: Number.parseFloat(getComputedStyle(el).fontSize),
        });
        for (
          let box = el;
          box && box !== section.parentElement;
          box = /** @type {HTMLElement} */ (box.parentElement)
        ) {
          const style = getComputedStyle(box);
          const clipX = style.overflowX === 'hidden' || style.overflowX === 'clip';
          const clipY = style.overflowY === 'hidden' || style.overflowY === 'clip';
          if (!clipX && !clipY) continue;
          const outer = box.getBoundingClientRect();
          const left = outer.left + box.clientLeft;
          const top = outer.top + box.clientTop;
          const cut = rects.some(
            (r) =>
              (clipX && (r.left < left - 1 || r.right > left + box.clientWidth + 1)) ||
              (clipY && (r.top < top - 1 || r.bottom > top + box.clientHeight + 1))
          );
          if (!cut) continue;
          const by = box === el ? 'itself' : window.__galleryDescribe(box).label;
          clipped.push({
            key: `clip ${run.path} ${text}`,
            section: id,
            target: `${run.label} "${text}"`,
            message: `text "${text}" in ${run.label} is cut off by ${by}`,
          });
          break;
        }
      }
      for (let i = 0; i < inSection.length; i += 1) {
        for (let j = i + 1; j < inSection.length; j += 1) {
          const a = inSection[i];
          const b = inSection[j];
          if (a.el === b.el) continue;
          const meets = a.rects.some((ra) =>
            b.rects.some(
              (rb) =>
                Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left) > 1 &&
                Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top) > 1
            )
          );
          if (!meets) continue;
          overlaps.push({
            key: `overlap ${a.path} ${a.text} ${b.path} ${b.text}`,
            section: id,
            target: `${a.label} "${a.text}" / ${b.label} "${b.text}"`,
            message: `text "${a.text}" in ${a.label} overlaps "${b.text}" in ${b.label}`,
          });
        }
      }
    }
    return { clipped, overlaps, runs, sizes };
  },
  /** The next frame after the fonts are there and what a change of size sets off has run. */
  settled: async () => {
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  },
  /**
   * Where focus is relative to the open overlay (`__galleryOverlay`, and everything else it added)
   * and its `trigger`, and what kind of overlay it is.
   */
  focusPlacement: (trigger) => {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    if (el === document.body || el === document.documentElement) el = null;
    const layer = window.__galleryOverlay;
    const added = window.__galleryAdded ?? [layer];
    const modalSelector = 'dialog:modal, [aria-modal="true"]';
    return {
      label: el ? window.__galleryDescribe(el).label : '<body>',
      inLayer: el !== null && added.some((root) => root?.contains(el)),
      // A context menu returns focus to its area, also when a button inside the area opened it.
      onTrigger:
        el !== null &&
        (trigger.contains(el) ||
          (el.matches('[data-context-menu-trigger]') && el.contains(trigger))),
      modal:
        layer !== null &&
        (layer.matches(modalSelector) ||
          layer.closest(modalSelector) !== null ||
          layer.querySelector(modalSelector) !== null),
      role: layer?.getAttribute('role') ?? layer?.localName ?? null,
      tabbable:
        layer !== null &&
        [...layer.querySelectorAll('*')].some(
          (node) => node.tabIndex >= 0 && !node.matches(':disabled') && node.checkVisibility()
        ),
      activeDescendant:
        trigger.hasAttribute('aria-activedescendant') ||
        trigger.getAttribute('role') === 'combobox',
      // A button that shows its navigation keeps the focus: Tab leads into it (APG disclosure).
      disclosure: layer?.localName === 'nav' && trigger.getAttribute('aria-controls') === layer.id,
    };
  },
  /**
   * Finds the enabled controls of `sections` that change something when operated, and keeps them for
   * `operate`. Those that open an overlay are left out: `visitOverlays` operates them. Returns how
   * many there are.
   */
  findOperable: (sections) => {
    const selector = [
      'button',
      ...['button', 'checkbox', 'columnheader', 'radio', 'slider', 'switch', 'tab'].map(
        (role) => `[role="${role}"]`
      ),
      '[role="grid"][tabindex="0"]',
      '[role="separator"][tabindex="0"]',
    ].join(', ');
    window.__galleryOperable = sections.flatMap((id) =>
      [...document.querySelectorAll(`section[id="${id}"] .gallery-demo :is(${selector})`)].filter(
        (el) =>
          !el.matches(':disabled, [aria-disabled="true"], [data-gallery-open], [aria-haspopup]') &&
          el.checkVisibility()
      )
    );
    return window.__galleryOperable.length;
  },
  /**
   * Scrolls operable control `index` into view and says how to operate it: `{ x, y, clicks }`, or
   * `{ key }` with the control focused. Null when an earlier control removed or disabled it.
   */
  operate: (index) => {
    const el = window.__galleryOperable[index];
    if (!el.isConnected || !el.checkVisibility() || el.matches(':disabled')) return null;
    el.scrollIntoView({ block: 'center' });
    if (el.matches('[role="slider"], [role="separator"], [role="grid"]')) {
      el.focus();
      return { key: el.matches('[role="grid"]') ? 'ArrowDown' : 'ArrowRight' };
    }
    const { left, top, width, height } = el.getBoundingClientRect();
    // Opening and closing a panel can animate differently.
    const clicks = el.hasAttribute('aria-expanded') ? 2 : 1;
    return { x: left + width / 2, y: top + height / 2, clicks };
  },
  /** Moves focus into the open overlay (its first focusable element), so Escape reaches it. */
  focusIntoOverlay: () => {
    const layer = window.__galleryOverlay;
    const target = [...(layer?.querySelectorAll('*') ?? [])].find(
      (node) => node.tabIndex >= 0 && node.checkVisibility()
    );
    (target ?? layer)?.focus();
  },
  /**
   * The focused element (through shadow roots) and its computed outline, or null when focus is on
   * <body>. `repeat` is true when the element was already a stop of this walk.
   */
  forcedColorsFocus: () => {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    if (!el || el === document.body || el === document.documentElement) return null;
    if (window.__galleryStops.includes(el)) return { repeat: true };
    window.__galleryStops.push(el);
    const style = getComputedStyle(el);
    const { section, label } = window.__galleryDescribe(el);
    return {
      repeat: false,
      section,
      label,
      inLayer: window.__galleryOverlay?.contains(el) ?? false,
      outline: style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0,
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
    };
  },
};

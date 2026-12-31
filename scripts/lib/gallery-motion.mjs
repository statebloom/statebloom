// gallery-motion.mjs: what may still animate when the user asks for reduced motion, for check:gallery
// (scripts/check-gallery.mjs, the `reduced-motion` check).
//
// The recorder keeps every CSS transition, CSS animation and Web Animation the page starts, from
// before its first script on: a transition lasts 120ms, so reading `document.getAnimations()` now
// and then would miss some. The rule (`motionProblem`) then allows two things:
//   1. A fade: only colours, opacity and visibility change, it ends, and it ends within MAX_FADE_MS.
//      WCAG 2.2 counts a change of colour or opacity as no motion (its definition of "motion
//      animation"), and 300ms is the longest duration token in packages/ui/tokens.css.
//   2. A loading ring: an endless animation that only rotates, on an element of at most MAX_RING CSS
//      px that says it is loading (inside `role="status"` or `aria-busy="true"`). It turns in place,
//      and packages/ui/src/spinner.ts and button.ts keep it on purpose: a still ring looks hung, so
//      the movement is the information.
// Everything else is a problem. A property the rule does not know counts as motion, so a new one has
// to be decided here. An indeterminate progress bar and a skeleton get no exception: progress.ts and
// skeleton.ts say that they stand still.
//
// Not seen: scripts that move an element frame by frame, smooth scrolling, SVG's own `<animate>`,
// and anything in a closed shadow root. The components use none of these.

/** The longest fade, in ms: the `slow` duration token. */
export const MAX_FADE_MS = 300;
/** The largest loading ring, in CSS px: the `lg` spinner. */
export const MAX_RING = 48;

const STILL = /^(?:opacity|visibility|fill|stroke|color|[a-z-]+-color)$/;
const TURN = /^(?:none|rotate\(-?[\d.]+(?:deg|rad|turn)\))$/;

/**
 * Why `motion` breaks the rule, or null when it is allowed. `motion` is
 * `{ properties, turns, duration, loading, size }`: the CSS properties it changes, every value it
 * gives `transform`, its whole length in ms (null for one without an end), whether the element says
 * it is loading, and the longer side of the element's box.
 */
export function motionProblem({ properties, turns, duration, loading, size }) {
  const moving = properties.filter((property) => !STILL.test(property));
  if (duration === null) {
    const ring =
      properties.length > 0 &&
      properties.every((property) => property === 'transform' || property === 'rotate') &&
      turns.every((value) => TURN.test(value));
    if (!ring) return `never stops (${properties.join(', ') || 'no readable property'})`;
    if (!loading) return 'turns without end and does not say that it is loading';
    return size > MAX_RING ? `turns without end and is larger than ${MAX_RING} CSS px` : null;
  }
  if (properties.length === 0) return 'changes no readable property';
  if (moving.length > 0) return `moves (${moving.join(', ')})`;
  return duration > MAX_FADE_MS
    ? `fades for ${Math.round(duration)}ms, longer than ${MAX_FADE_MS}ms`
    : null;
}

/* oxlint-disable no-undef -- these callbacks run inside the page */
const inPage = {
  record: () => {
    const seen = new WeakSet();
    const records = [];
    const push = (el, name, motion) =>
      records.push({
        el,
        name,
        // The element may be gone, or moved, by the time the records are read.
        section: el.closest('section[data-testid^="gallery.section."]')?.id ?? null,
        loading: el.closest('[role="status"], [aria-busy="true"]') !== null,
        // The laid out size: a turning box's bounding box is up to 1.41 times as large.
        size: Math.max(el.offsetWidth ?? 0, el.offsetHeight ?? 0),
        ...motion,
      });
    const add = (animation, name) => {
      if (seen.has(animation)) return;
      seen.add(animation);
      const { effect } = animation;
      if (!effect?.target) return;
      const frames = effect.getKeyframes();
      const { endTime } = effect.getComputedTiming();
      const properties = new Set(
        frames.flatMap((frame) =>
          Object.keys(frame)
            .filter((key) => !['offset', 'computedOffset', 'easing', 'composite'].includes(key))
            .map((key) => key.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`))
        )
      );
      push(effect.target, name, {
        pseudo: effect.pseudoElement ?? '',
        properties: [...properties],
        turns: frames.flatMap(({ transform }) => transform ?? []),
        duration: Number.isFinite(endTime) ? endTime : null,
      });
    };
    const kind = (animation) =>
      animation.transitionProperty === undefined
        ? animation.animationName === undefined
          ? 'Web Animation'
          : `animation "${animation.animationName}"`
        : `transition of ${animation.transitionProperty}`;
    const sweep = () => {
      for (const animation of document.getAnimations()) add(animation, kind(animation));
    };
    document.addEventListener('animationstart', sweep, true);
    document.addEventListener(
      'transitionrun',
      ({ target, propertyName, pseudoElement }) => {
        sweep();
        const running = document
          .getAnimations()
          .some(
            ({ effect, transitionProperty }) =>
              effect?.target === target &&
              transitionProperty === propertyName &&
              (effect?.pseudoElement ?? '') === pseudoElement
          );
        if (running) return;
        // One slow frame can hold a whole transition: only the event is left to tell of it.
        push(target, `transition of ${propertyName}`, {
          pseudo: pseudoElement,
          properties: [propertyName],
          turns: [],
          duration: 0,
        });
      },
      true
    );
    const { animate } = Element.prototype;
    Element.prototype.animate = function record(...args) {
      const animation = animate.apply(this, args);
      add(animation, 'Web Animation');
      return animation;
    };
    window.__galleryMotion = { records, sweep };
  },
  /** The records since the last call, once the frames in which a change starts to animate are over. */
  take: async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const { records, sweep } = window.__galleryMotion;
    sweep();
    return records.splice(0).map(({ el, pseudo, section, ...motion }) => {
      const { label } = window.__galleryDescribe(el);
      const around = el.parentElement
        ? ` in ${window.__galleryDescribe(el.parentElement).label}`
        : '';
      return {
        ...motion,
        section,
        label: `${label}${pseudo}${label.endsWith('""') ? around : ''}`,
      };
    });
  },
  /** Starts a movement the rule forbids, on an element of its own that is then removed. */
  canary: async () => {
    const probe = document.createElement('div');
    probe.id = 'motion-canary';
    probe.style.transition = 'transform 50ms';
    document.body.append(probe);
    probe.getBoundingClientRect();
    probe.style.transform = 'translateX(1px)';
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    probe.remove();
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  },
};
/* oxlint-enable no-undef */

/** Records what animates on every page of `context` opened from now on. */
export const recordMotion = (context) => context.addInitScript(inPage.record);

/**
 * What started since the last call on a page of a {@link recordMotion} context, with
 * `window.__galleryDescribe` installed: `{ section, name, label, problem }`, `problem` being null for
 * what the rule allows.
 */
export async function takeMotion(page) {
  const motions = await page.evaluate(inPage.take);
  return motions.map(({ section, name, label, ...motion }) => ({
    section,
    name,
    label,
    problem: motionProblem(/** @type {any} */ (motion)),
  }));
}

/** Whether `page` asks for reduced motion and the recorder reports a movement it starts itself. */
export async function recorderWorks(page) {
  const reduced = await page.evaluate(inPage.canary);
  const motions = await takeMotion(page);
  return (
    reduced && motions.some(({ label, problem }) => label.includes('#motion-canary') && problem)
  );
}

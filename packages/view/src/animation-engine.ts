// SPIKE (#1137): `animate`, `press` and `hover` over the Web Animations API, in place of `motion`.
//
// One CSS property is one `Animation`, so each has its own spring and can be interrupted alone. A spring is
// solved in progress (0 to 1) and handed to the browser as a `linear()` easing.

import type {
  AnimationEasing,
  AnimationEngine,
  AnimationOptions,
  DOMKeyframesDefinition,
  OnHoverStartEvent,
  OnPressStartEvent,
} from './animation-controller.js';

// --- Spring ------------------------------------------------------------------------------------------

/** Rest thresholds on progress: within half a percent of the target and all but still. */
const REST_DELTA = 0.005;
const REST_SPEED = 0.01;
const SAMPLE_SECONDS = 0.01;
const MAX_SECONDS = 10;

export interface Spring {
  /** Seconds until the spring is at rest. */
  readonly duration: number;
  /** Progress at `t` seconds: 0 at the start, 1 at the target. */
  position(t: number): number;
  /** Progress per second at `t` seconds. */
  velocity(t: number): number;
}

/** `stiffness`, `damping` or `mass` describe the spring; without them `visualDuration` and `bounce` do, by
 * Motion's conversion. `velocity` is the starting speed in progress per second. */
export function solveSpring(options: AnimationOptions, velocity = 0): Spring {
  let { stiffness = 100, damping = 10, mass = 1 } = options;
  if (
    options.stiffness === undefined &&
    options.damping === undefined &&
    options.mass === undefined
  ) {
    const root = (2 * Math.PI) / ((options.visualDuration ?? 0.3) * 1.2);
    stiffness = root * root;
    damping = 2 * Math.min(1, Math.max(0.05, 1 - (options.bounce ?? 0.3))) * root;
    mass = 1;
  }
  const omega = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));

  // `x` is the distance left, as a share of the whole: x(0) = 1, x'(0) = -velocity.
  let state: (t: number) => readonly [x: number, dx: number];
  if (Math.abs(zeta - 1) < 1e-6) {
    const b = omega - velocity;
    state = (t) => {
      const decay = Math.exp(-omega * t);
      return [decay * (1 + b * t), decay * (b - omega * (1 + b * t))];
    };
  } else if (zeta < 1) {
    const damped = omega * Math.sqrt(1 - zeta * zeta);
    const b = (zeta * omega - velocity) / damped;
    state = (t) => {
      const decay = Math.exp(-zeta * omega * t);
      const cos = Math.cos(damped * t);
      const sin = Math.sin(damped * t);
      return [
        decay * (cos + b * sin),
        decay * ((b * damped - zeta * omega) * cos - (damped + zeta * omega * b) * sin),
      ];
    };
  } else {
    const spread = omega * Math.sqrt(zeta * zeta - 1);
    const fast = -zeta * omega - spread;
    const slow = -zeta * omega + spread;
    const cSlow = (-velocity - fast) / (slow - fast);
    const cFast = 1 - cSlow;
    state = (t) => {
      const a = cSlow * Math.exp(slow * t);
      const b = cFast * Math.exp(fast * t);
      return [a + b, slow * a + fast * b];
    };
  }

  let duration = SAMPLE_SECONDS;
  while (duration < MAX_SECONDS) {
    const [x, dx] = state(duration);
    if (Math.abs(x) <= REST_DELTA && Math.abs(dx) <= REST_SPEED) break;
    duration += SAMPLE_SECONDS;
  }
  return {
    duration,
    position: (t) => 1 - state(t)[0],
    velocity: (t) => -state(t)[1],
  };
}

/** `curve` (progress to progress) as a CSS `linear()` easing of `points` + 1 stops. */
function linear(curve: (progress: number) => number, points: number): string {
  const stops: number[] = [];
  for (let i = 0; i <= points; i++) stops.push(Math.round(curve(i / points) * 1e4) / 1e4);
  return `linear(${stops.join(',')})`;
}

// --- Keyframes ---------------------------------------------------------------------------------------

type Value = number | string | null;

const BEZIERS: Record<string, string> = {
  linear: 'linear',
  easeIn: 'cubic-bezier(0.42,0,1,1)',
  easeOut: 'cubic-bezier(0,0,0.58,1)',
  easeInOut: 'cubic-bezier(0.42,0,0.58,1)',
  circIn: 'cubic-bezier(0.55,0,1,0.45)',
  circOut: 'cubic-bezier(0,0.55,0.45,1)',
  circInOut: 'cubic-bezier(0.85,0,0.15,1)',
  backIn: 'cubic-bezier(0.31,0.01,0.66,-0.59)',
  backOut: 'cubic-bezier(0.33,1.53,0.69,0.99)',
  backInOut: 'cubic-bezier(0.68,-0.6,0.32,1.6)',
  anticipate: 'cubic-bezier(0.68,-0.6,0.32,1.6)',
};

function easingOf(ease: AnimationEasing): string {
  if (typeof ease === 'function') return linear(ease, 40);
  return typeof ease === 'string' ? BEZIERS[ease]! : `cubic-bezier(${ease.join(',')})`;
}

const isEasingList = (ease: AnimationEasing | AnimationEasing[]): ease is AnimationEasing[] =>
  Array.isArray(ease) && typeof ease[0] !== 'number';

/** The individual transform property each shorthand sets, and which of its components. */
const TRANSFORMS: Record<string, readonly [property: string, axis: number]> = {
  x: ['translate', 0],
  y: ['translate', 1],
  scale: ['scale', -1],
  scaleX: ['scale', 0],
  scaleY: ['scale', 1],
  rotate: ['rotate', 0],
};
const PX =
  /^(?:width|height|top|left|right|bottom|inset|margin|padding|gap|borderRadius|borderWidth|translate|fontSize)/;

const unit = (property: string, value: number): string =>
  property === 'rotate' ? `${value}deg` : PX.test(property) ? `${value}px` : `${value}`;

const cssName = (property: string): string =>
  property.startsWith('--') ? property : property.replaceAll(/[A-Z]/g, '-$&').toLowerCase();

/** The two components of a computed `translate` or `scale`. */
function components(property: string, computed: string): string[] {
  const rest = property === 'scale' ? '1' : '0px';
  const [a = rest, b = property === 'scale' ? a : rest] =
    computed === 'none' || computed === '' ? [] : computed.split(' ');
  return [a, b];
}

/** Keyframe strings for each CSS property, `null` and a lone target filled from the current style. */
function properties(element: Element, keyframes: DOMKeyframesDefinition): Map<string, string[]> {
  const computed = getComputedStyle(element);
  const result = new Map<string, string[]>();
  const pairs = new Map<string, string[][]>();
  for (const [name, given] of Object.entries(keyframes)) {
    const values: Value[] = Array.isArray(given) ? given : [null, given];
    const transform = TRANSFORMS[name];
    const property = transform?.[0] ?? name;
    const current = computed.getPropertyValue(cssName(property));
    if (property === 'translate' || property === 'scale') {
      const now = components(property, current);
      // An axis not named here goes on to where a running animation was taking it.
      const running = moving.get(element)?.get(property);
      const ahead =
        running?.animation.playState === 'running' ? components(property, running.target) : now;
      const axes =
        pairs.get(property) ??
        now.map((value, axis) => values.map((_, i) => (i === 0 ? value : ahead[axis]!)));
      values.forEach((value, i) => {
        for (const axis of transform![1] === -1 ? [0, 1] : [transform![1]]) {
          axes[axis]![i] =
            value === null ? now[axis]! : typeof value === 'number' ? unit(property, value) : value;
        }
      });
      pairs.set(property, axes);
      continue;
    }
    const fallback = property === 'rotate' && current === 'none' ? '0deg' : current;
    result.set(
      property,
      values.map((value) =>
        value === null ? fallback : typeof value === 'number' ? unit(property, value) : value
      )
    );
  }
  for (const [property, [first, second]] of pairs) {
    result.set(
      property,
      first!.map((value, i) => `${value} ${second![i] ?? second!.at(-1)}`)
    );
  }
  return result;
}

// --- animate -----------------------------------------------------------------------------------------

/** The spring that moves a property now, so that an interruption can carry its speed. */
interface Moving {
  readonly animation: Animation;
  /** Value units the spring's progress of 1 stands for, per component. */
  readonly distance: readonly number[];
  readonly spring: Spring | undefined;
  readonly target: string;
}

const moving = new WeakMap<Element, Map<string, Moving>>();

/** The starting speed, in progress per second, that continues the spring `running` onto `distance`. */
function carried(running: Moving | undefined, distance: readonly number[]): number {
  if (running?.spring === undefined || running.animation.playState !== 'running') return 0;
  const t = Number(running.animation.currentTime ?? 0) / 1000;
  // The component that has furthest to go sets the speed: one curve serves both.
  const axis = distance.reduce(
    (best, d, i) => (Math.abs(d) > Math.abs(distance[best]!) ? i : best),
    0
  );
  const target = distance[axis]!;
  if (target === 0) return 0;
  return (running.spring.velocity(t) * (running.distance[axis] ?? 0)) / target;
}

export const animate: AnimationEngine['animate'] = (element, keyframes, options) => {
  const { style } = element as HTMLElement;
  const byProperty = moving.get(element) ?? new Map<string, Moving>();
  moving.set(element, byProperty);

  // Read every starting value before an animation is cancelled, which would drop it.
  const targets = properties(element, keyframes);
  const animations: Animation[] = [];
  const done: Array<Promise<void>> = [];

  for (const [property, values] of targets) {
    const running = byProperty.get(property);
    // The browser does not interpolate to `auto` everywhere, so animate to the size it resolves to.
    const end = values.at(-1)!;
    if (end === 'auto') {
      const before = style.getPropertyValue(cssName(property));
      style.setProperty(cssName(property), end);
      values[values.length - 1] = getComputedStyle(element).getPropertyValue(cssName(property));
      style.setProperty(cssName(property), before);
    }
    const from = values[0]!.split(' ').map((part) => Number.parseFloat(part) || 0);
    const distance = values
      .at(-1)!
      .split(' ')
      .map((part, i) => (Number.parseFloat(part) || 0) - (from[i] ?? 0));
    let spring: Spring | undefined;
    if (options.type === 'spring') {
      const given =
        options.velocity === undefined || distance[0] === 0
          ? undefined
          : options.velocity / distance[0]!;
      spring = solveSpring(options, given ?? carried(running, distance));
    }
    running?.animation.cancel();

    const { ease = 'easeOut', times } = options;
    const frames = values.map((value, i): Keyframe => {
      const frame: Keyframe = { [property]: value };
      if (times !== undefined) frame.offset = times[i]!;
      // A tween eases each segment; a spring eases the whole run (`easing` below).
      if (spring === undefined) {
        frame.easing = easingOf(isEasingList(ease) ? (ease[i] ?? 'linear') : ease);
      }
      return frame;
    });
    const duration = spring?.duration ?? options.duration ?? 0.3;
    const iterations = (options.repeat ?? 0) + 1;
    const alternates = options.repeatType === 'reverse' || options.repeatType === 'mirror';
    const animation = element.animate(frames, {
      delay: (options.delay ?? 0) * 1000,
      direction: alternates ? 'alternate' : 'normal',
      duration: duration * 1000,
      easing:
        spring === undefined
          ? 'linear'
          : linear((p) => (p === 1 ? 1 : spring.position(p * duration)), Math.ceil(duration * 60)),
      fill: 'both',
      iterations,
    });
    byProperty.set(property, { animation, target: values.at(-1)!, spring, distance });
    animations.push(animation);

    const final =
      alternates && iterations % 2 === 0 ? values[0]! : end === 'auto' ? end : values.at(-1)!;
    done.push(
      animation.finished.then(() => {
        style.setProperty(cssName(property), final);
        animation.cancel();
      })
    );
  }

  return {
    // Each property on its own: another call may take over one and leave the rest running.
    finished: Promise.allSettled(done),
    stop() {
      for (const animation of animations) {
        if (animation.playState === 'idle' || animation.playState === 'finished') continue;
        // Throws for an element that is not rendered, which has no current value to keep.
        try {
          animation.commitStyles();
        } catch {
          /* not rendered */
        }
        animation.cancel();
      }
    },
  };
};

// --- Gestures ----------------------------------------------------------------------------------------

export const hover = (element: Element, onHoverStart: OnHoverStartEvent): (() => void) => {
  const controller = new AbortController();
  const options = { passive: true, signal: controller.signal };
  let end: ((event: PointerEvent) => void) | void;
  let isDown = false;
  let isLeft = false;
  const finish = (event: PointerEvent) => {
    end?.(event);
    end = undefined;
  };
  element.addEventListener(
    'pointerenter',
    (event) => {
      const pointer = event as PointerEvent;
      if (pointer.pointerType === 'touch') return;
      isLeft = false;
      end ??= onHoverStart(element, pointer);
    },
    options
  );
  element.addEventListener(
    'pointerleave',
    (event) => {
      // A drag that leaves with the button down stays hovered until the button is let go.
      if (isDown) isLeft = true;
      else finish(event as PointerEvent);
    },
    options
  );
  element.addEventListener(
    'pointerdown',
    () => {
      isDown = true;
      const release = new AbortController();
      const up = (event: Event) => {
        release.abort();
        isDown = false;
        if (isLeft) finish(event as PointerEvent);
      };
      const signal = AbortSignal.any([controller.signal, release.signal]);
      window.addEventListener('pointerup', up, { signal });
      window.addEventListener('pointercancel', up, { signal });
    },
    options
  );
  return () => controller.abort();
};

const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex], [contenteditable]';

export const press = (element: Element, onPressStart: OnPressStartEvent): (() => void) => {
  const controller = new AbortController();
  const options = { passive: true, signal: controller.signal };
  let release: AbortController | undefined;

  const start = (event: PointerEvent, isKey: boolean) => {
    if (release !== undefined) return;
    release = new AbortController();
    const end = onPressStart(element, event);
    const signal = AbortSignal.any([controller.signal, release.signal]);
    // Capture, so that a descendant that stops propagation cannot leave the press open.
    const while_ = { capture: true, passive: true, signal };
    const finish = (ending: PointerEvent, success: boolean) => {
      release?.abort();
      release = undefined;
      end?.(ending, { success });
    };
    if (isKey) {
      element.addEventListener(
        'keyup',
        (key) => {
          if ((key as KeyboardEvent).key === 'Enter') finish(new PointerEvent('pointerup'), true);
        },
        while_
      );
      element.addEventListener(
        'blur',
        () => finish(new PointerEvent('pointercancel'), false),
        while_
      );
      return;
    }
    window.addEventListener(
      'pointerup',
      (up) => {
        if (up.isPrimary) finish(up, up.composedPath().includes(element));
      },
      while_
    );
    window.addEventListener('pointercancel', (cancel) => finish(cancel, false), while_);
  };

  element.addEventListener(
    'pointerdown',
    (event) => {
      const pointer = event as PointerEvent;
      if (pointer.isPrimary && pointer.button <= 0) start(pointer, false);
    },
    options
  );
  element.addEventListener(
    'keydown',
    (event) => {
      const key = event as KeyboardEvent;
      if (key.key === 'Enter' && !key.repeat) {
        start(new PointerEvent('pointerdown', { isPrimary: true }), true);
      }
    },
    options
  );
  if ('tabIndex' in element && !element.matches(FOCUSABLE)) (element as HTMLElement).tabIndex = 0;
  return () => {
    controller.abort();
    release = undefined;
  };
};

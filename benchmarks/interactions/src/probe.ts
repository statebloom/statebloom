// Measures from an input event to a painted frame, in the page. A frame counts as painted at the first
// task after its animation frame callbacks: the browser has drawn it by then.

/** What one input caused, in milliseconds. */
export interface Reading {
  /** The time between each two animation frames, from the input on. */
  readonly frames: readonly number[];
  /** The total of the tasks over 50 ms that ran, wholly or in part, before the end state was painted. */
  readonly longTasks: number;
  /** From the time stamp of the input event to the first painted frame with the end state. */
  readonly paint: number;
}

const nextFrame = (): Promise<number> => new Promise(requestAnimationFrame);

/** Two frames: whatever the last action scheduled has rendered by then. */
export async function settle(): Promise<void> {
  await nextFrame();
  await nextFrame();
}

/** Resolves with the reading once `reached()` holds after a paint, or `null` after `deadlineMs`. */
export async function watchInput(
  type: string,
  reached: () => boolean,
  deadlineMs: number
): Promise<Reading | null> {
  if (!PerformanceObserver.supportedEntryTypes.includes('longtask')) {
    throw new Error('this browser does not report long tasks');
  }
  const tasks: PerformanceEntry[] = [];
  const observer = new PerformanceObserver((list) => tasks.push(...list.getEntries()));
  observer.observe({ type: 'longtask' });
  let input: number | undefined;
  const onInput = (event: Event): void => {
    input ??= event.timeStamp;
  };
  addEventListener(type, onInput, { capture: true });
  const { port1, port2 } = new MessageChannel();
  const frames: number[] = [];
  const deadline = performance.now() + deadlineMs;
  let last: number | undefined;
  try {
    for (;;) {
      const frame = await nextFrame();
      const afterPaint = new Promise<number>((resolve) => {
        port1.onmessage = () => resolve(performance.now());
      });
      port2.postMessage(null);
      const painted = await afterPaint;
      if (painted > deadline) return null;
      if (input === undefined) continue;
      if (last !== undefined) frames.push(frame - last);
      last = frame;
      if (!reached()) continue;
      const start = input;
      // The browser reports a long task a while after it ended.
      await settle();
      tasks.push(...observer.takeRecords());
      const longTasks = tasks
        .filter(({ duration, startTime }) => startTime < painted && startTime + duration > start)
        .reduce((total, { duration }) => total + duration, 0);
      return { frames, longTasks, paint: painted - start };
    }
  } finally {
    observer.disconnect();
    removeEventListener(type, onInput, { capture: true });
    port1.close();
  }
}

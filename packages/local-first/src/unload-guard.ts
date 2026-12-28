// Asks the user before the page unloads, through the browser's own `beforeunload` dialog.

function askFirst(event: Event): void {
  event.preventDefault();
}

/**
 * Turns the browser's "leave this page?" dialog on and off. The listener exists only while it is on,
 * since a `beforeunload` listener can keep a page out of the back/forward cache.
 */
export function createUnloadGuard(): (isOn: boolean) => void {
  let wasOn = false;
  return (isOn) => {
    if (isOn === wasOn) return;
    wasOn = isOn;
    if (isOn) addEventListener('beforeunload', askFirst);
    else removeEventListener('beforeunload', askFirst);
  };
}

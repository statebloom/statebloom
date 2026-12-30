// Asks the user before the page unloads, through the browser's own `beforeunload` dialog.

/**
 * Turns the browser's "leave this page?" dialog on and off. The listener exists only while it is on,
 * since a `beforeunload` listener can keep a page out of the back/forward cache. Each guard has a listener of
 * its own: a page can have two stores.
 */
export function createUnloadGuard(): (isOn: boolean) => void {
  const askFirst = (event: Event): void => event.preventDefault();
  let wasOn = false;
  return (isOn) => {
    if (isOn === wasOn) return;
    wasOn = isOn;
    if (isOn) addEventListener('beforeunload', askFirst);
    else removeEventListener('beforeunload', askFirst);
  };
}

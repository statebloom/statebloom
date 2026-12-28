// Sets the theme the user chose on <html data-theme> before the first paint. A classic script in
// <head> holds up rendering until it has run, and a module does not. It is a file of its own because
// the app's Content-Security-Policy refuses an inline script. src/theme-switch.ts stores the choice.
{
  let stored = null;
  try {
    stored = localStorage.getItem('theme');
  } catch {
    // The browser blocks storage for this site: the choice lasts until the page is reloaded.
  }
  // 'system' follows the operating system.
  document.documentElement.dataset.theme = ['light', 'dark'].includes(stored) ? stored : 'system';
}

// Shows the #app-failed message of index.html when the app's module does not load, or throws before
// the app has mounted. It is a classic script in its own file, so it runs when the module cannot,
// and a policy with `script-src 'self'` allows it. src/app.ts removes the message once mounted.
const showFailure = () => {
  const message = document.getElementById('app-failed');
  if (message) message.hidden = false;
};

addEventListener(
  'error',
  (event) => {
    // A script that did not load, or an error nothing caught. A missing image is neither.
    if (event.target === window || event.target instanceof HTMLScriptElement) showFailure();
  },
  true
);
addEventListener('unhandledrejection', showFailure);

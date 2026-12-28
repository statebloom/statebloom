// Starts the app in index.html. Importing a module that calls `defineView` registers its element, and
// router.ts imports the pages.
import { createHistoryNavigator } from '@statebloom/router';
import { installUnregisteredElementCheck, skipLink } from '@statebloom/view';
import { defineToaster } from '@statebloom/view/overlays';
import { startRouter } from './router';
import './theme-switch';

defineToaster();

// The first Tab stop of the page.
document.body.prepend(skipLink({ href: '#main-content', label: 'Skip to content' }));

startRouter(createHistoryNavigator(), document.getElementById('page')!);

// The app has mounted, so the message index.html keeps for a failed start goes. It stays when an
// element threw on the way here and public/load-failure.js is already showing it.
const failure = document.getElementById('app-failed');
if (failure?.hidden) failure.remove();

// In development, warns about an `sb-` tag that no imported module registers. It would stay an empty
// element without a word. A production build leaves the check out.
if (import.meta.env.DEV) installUnregisteredElementCheck();

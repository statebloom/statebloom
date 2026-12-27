// @vitest-environment happy-dom
// What the "Translating built-in text" page says its samples (./translation.ts) do.
import { afterEach, expect, it } from 'vitest';
import { messageLocale, provideMessages } from '@statebloom/view/messages';
import { defineOverlay, type OverlayElement } from '@statebloom/view/overlays';
import {
  addTranslation,
  changeLanguage,
  nameCloseButton,
  provideLoadedMessages,
} from './translation.js';

defineOverlay();

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute('lang');
  messageLocale.set(undefined);
});

function mountOverlay(): { closeLabel: () => string | null; overlay: OverlayElement } {
  const overlay = document.createElement('sb-overlay') as OverlayElement;
  document.body.append(overlay);
  overlay.configuration = {
    content: document.createElement('p'),
    onClose: () => {},
    title: 'Settings',
  };
  return {
    closeLabel: () => overlay.querySelector('[data-overlay-close]')!.getAttribute('aria-label'),
    overlay,
  };
}

it('changes the text of a mounted element with the language, and of one element alone', () => {
  const { closeLabel, overlay } = mountOverlay();
  expect(closeLabel()).toBe('Close dialog');
  changeLanguage('de-AT');
  expect(closeLabel()).toBe('Dialog schließen');
  nameCloseButton(overlay);
  expect(closeLabel()).toBe('Leave the settings');
});

it('shows a translation that loads later', () => {
  provideLoadedMessages();
  changeLanguage('fr');
  const { closeLabel } = mountOverlay();
  expect(closeLabel()).toBe('Close dialog');
  addTranslation('fr', { overlay: { close: 'Fermer la fenêtre' } });
  expect(closeLabel()).toBe('Fermer la fenêtre');
  provideMessages(undefined);
});

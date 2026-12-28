// The message catalog itself: which text wins, when a reader hears of a change, and the development
// report of English text on a page in another language (SB407). The elements that use it are covered by
// `packages/ui/src/messages.test.ts`.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { capture } from './diagnostics.js';
import {
  InstanceMessages,
  messageLocale,
  messageSource,
  provideMessages,
  type MessageCatalog,
} from './messages.js';
import { computed, effect, signal } from './signals.js';
import { resetUntranslatedTextCheck } from './untranslated-text-check.js';

const slider = messageSource({ resizable: { decrease: 'Smaller', increase: 'Larger' } });
const both = messageSource({ overlay: { close: 'Close' } }, slider);

const german: Partial<MessageCatalog> = {
  resizable: { decrease: 'Kleiner', increase: 'Größer' },
};

afterEach(() => {
  provideMessages(undefined);
  messageLocale.set(undefined);
  document.documentElement.removeAttribute('lang');
});

describe('messageSource()', () => {
  it('gives English, then the translation, then the override, message by message', () => {
    expect(both.read()).toEqual({ close: 'Close', decrease: 'Smaller', increase: 'Larger' });
    provideMessages(() => german);
    expect(both.read()).toEqual({ close: 'Close', decrease: 'Kleiner', increase: 'Größer' });
    expect(both.read({ increase: '+' })).toEqual({
      close: 'Close',
      decrease: 'Kleiner',
      increase: '+',
    });
  });

  it('hands the provider the locale, or the language of the page until one is set', () => {
    document.documentElement.lang = 'de-AT';
    const seen: string[] = [];
    provideMessages((locale) => {
      seen.push(locale);
      return undefined;
    });
    slider.read();
    messageLocale.set('fr');
    slider.read();
    expect(seen).toEqual(['de-AT', 'fr']);
  });

  it('is tracked like a signal', () => {
    const label = computed(() => slider.read().decrease);
    expect(label()).toBe('Smaller');
    provideMessages(() => german);
    expect(label()).toBe('Kleiner');
  });

  it('follows a signal the provider reads, such as a translation that loads later', () => {
    const loaded = signal<Partial<MessageCatalog> | undefined>(undefined);
    provideMessages(() => loaded());
    let heard = 0;
    const stop = slider.subscribe(() => (heard += 1));
    loaded.set(german);
    expect(heard).toBe(1);
    expect(slider.read().increase).toBe('Größer');
    stop();
    loaded.set(undefined);
    expect(heard).toBe(1);
  });

  it('calls every subscriber once per change, and none that an earlier one ended', () => {
    const heard: string[] = [];
    const stopFirst = slider.subscribe(() => {
      heard.push('first');
      stopSecond();
    });
    const stopSecond = both.subscribe(() => heard.push('second'));
    expect(heard).toEqual([]);
    messageLocale.set('de');
    expect(heard).toEqual(['first']);
    stopFirst();
    messageLocale.set('fr');
    expect(heard).toEqual(['first']);
  });

  it('outlives the effect in which the first element connected', () => {
    let heard = 0;
    let stop: (() => void) | undefined;
    const dispose = effect(() => {
      stop ??= slider.subscribe(() => (heard += 1));
    });
    dispose();
    messageLocale.set('de');
    expect(heard).toBe(1);
    stop!();
  });
});

describe('InstanceMessages', () => {
  it('renders for an override and, while connected, for a new language', () => {
    let renders = 0;
    const messages = new InstanceMessages(slider, () => (renders += 1));
    const own = { decrease: '-' };
    messages.override = own;
    messages.override = own;
    expect(renders).toBe(1);
    messageLocale.set('de');
    expect(renders).toBe(1);
    messages.connect();
    messages.connect();
    messageLocale.set('fr');
    expect(renders).toBe(2);
    messages.disconnect();
    messageLocale.set('it');
    expect(renders).toBe(2);
    expect(messages.text).toEqual({ decrease: '-', increase: 'Larger' });
  });

  it('does not subscribe an effect that renders the element', () => {
    const messages = new InstanceMessages(slider, () => {});
    let runs = 0;
    const stop = effect(() => {
      runs += 1;
      void messages.text.decrease;
    });
    messageLocale.set('de');
    expect(runs).toBe(1);
    stop();
  });
});

describe('English text on a page in another language (SB407)', () => {
  let recording: ReturnType<typeof capture>;
  beforeEach(() => {
    resetUntranslatedTextCheck();
    recording = capture();
  });
  afterEach(() => recording.stop());

  it('is reported once for the page, with the message and the language', () => {
    document.documentElement.lang = 'de';
    void slider.read().decrease;
    void slider.read().increase;
    void both.read().close;
    expect(recording.events).toHaveLength(1);
    expect(recording.events[0]!.code).toBe('SB407');
    expect(recording.events[0]!.message).toContain('"de"');
    expect(recording.events[0]!.message).toContain('"resizable.decrease"');
  });

  it.each(['', 'en', 'en-GB', 'EN'])('is not reported for lang="%s"', (lang) => {
    document.documentElement.lang = lang;
    void slider.read().decrease;
    expect(recording.events).toEqual([]);
  });

  it('is not reported for text that is read and translated or set, whatever else there is', () => {
    document.documentElement.lang = 'de';
    void slider.read({ decrease: 'Kleiner' }).decrease;
    provideMessages(() => german);
    void both.read().increase;
    expect(recording.events).toEqual([]);
    void both.read().close;
    expect(recording.events[0]!.message).toContain('"overlay.close"');
  });
});

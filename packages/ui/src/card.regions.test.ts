// The regions of a card with the checked-in stylesheets: children with a hook attribute, which the card
// styles where they are.
import './test-setup.js';
import type {} from '@vitest/browser-playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cdp, server } from 'vitest/browser';
import { html, nothing, render } from '@statebloom/view';
import { card, defineCard, type CardSize } from './card.js';

const sheets: HTMLLinkElement[] = [];

beforeAll(async () => {
  for (const file of ['../styles.css', '../pre-upgrade.css']) {
    const sheet = document.createElement('link');
    sheet.rel = 'stylesheet';
    sheet.href = new URL(file, import.meta.url).href;
    const loaded = Promise.withResolvers<Event>();
    sheet.onload = loaded.resolve;
    sheet.onerror = loaded.reject;
    document.head.append(sheet);
    sheets.push(sheet);
    await loaded.promise;
  }
});
afterAll(() => {
  for (const sheet of sheets) sheet.remove();
});
afterEach(() => document.body.replaceChildren());

const picture = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="10"/>'
)}`;

const regions = (size: CardSize = 'md'): string => `
  <sb-card size="${size}" style="width: 300px">
    <img data-card-media src="${picture}" alt="">
    <div data-card-header>Title</div>
    <div data-card-body>Body</div>
    <footer data-card-footer><button type="button">Open</button></footer>
  </sb-card>`;

const plain = (size: CardSize): string =>
  `<sb-card size="${size}" style="width: 300px"><p>Text</p></sb-card>`;

const sizes: readonly (readonly [CardSize, string])[] = [
  ['sm', '12px'],
  ['md', '16px'],
  ['lg', '24px'],
];

async function loaded(host: Element): Promise<void> {
  await Promise.all([...host.querySelectorAll('img')].map((image) => image.decode()));
}

/** The places and paddings that a definition which arrives late must not move. */
function layout(host: Element): unknown[] {
  return [...host.querySelectorAll('sb-card, sb-card *')].map((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    const { margin, padding } = getComputedStyle(element);
    return { x, y, width, height, margin, padding };
  });
}

// First in the file: nothing has defined `sb-card` yet.
describe('before the card is defined', () => {
  it('reserves the padding of a card with regions and of one without', async () => {
    const host = document.createElement('div');
    host.innerHTML = sizes.map(([size]) => regions(size) + plain(size)).join('');
    document.body.append(host);
    await loaded(host);
    expect(customElements.get('sb-card')).toBeUndefined();
    const before = layout(host);

    defineCard();

    expect(layout(host)).toEqual(before);
  });
});

const factory = (): unknown =>
  html`<div style="width: 300px">
    ${card(
      {
        media: html`<img src=${picture} alt="" />`,
        header: 'Title',
        footer: html`<button type="button">Open</button>`,
      },
      'Body'
    )}
  </div>`;

const forms: readonly (readonly [string, (host: HTMLElement) => void])[] = [
  ['HTML', (host) => (host.innerHTML = regions())],
  ['card()', (host) => render(factory(), host)],
];

async function mounted(fill: (host: HTMLElement) => void, dir = 'ltr'): Promise<HTMLElement> {
  defineCard();
  const host = document.createElement('div');
  host.dir = dir;
  document.body.append(host);
  fill(host);
  await loaded(host);
  return host.querySelector<HTMLElement>(String.raw`sb-card, .sb\:rounded-surface`)!;
}

const part = (surface: Element, name: string): HTMLElement =>
  surface.querySelector<HTMLElement>(`:scope > [data-card-${name}]`)!;

describe.each(forms)('a card with regions from %s', (_form, fill) => {
  it.each(['ltr', 'rtl'])(
    'brings the media to the edges and divides the footer, %s',
    async (dir) => {
      const surface = await mounted(fill, dir);
      const box = surface.getBoundingClientRect();
      const image = surface.querySelector('img')!.getBoundingClientRect();

      expect(getComputedStyle(surface).padding).toBe('0px');
      expect([image.left, image.right, image.top]).toEqual([
        box.left + 1,
        box.right - 1,
        box.top + 1,
      ]);
      for (const name of ['header', 'body', 'footer']) {
        expect(getComputedStyle(part(surface, name)).paddingInlineStart).toBe('16px');
      }
      expect(getComputedStyle(part(surface, 'body')).paddingTop).toBe('0px');
      const footer = getComputedStyle(part(surface, 'footer'));
      expect([footer.borderTopWidth, footer.borderTopStyle]).toEqual(['1px', 'solid']);
      expect(footer.borderTopColor).toBe(getComputedStyle(surface).borderTopColor);
      expect(part(surface, 'footer').getBoundingClientRect().width).toBe(box.width - 2);
    }
  );

  it('clips the media to the corners and no focus ring inside', async () => {
    const surface = await mounted(fill);
    const radius = getComputedStyle(surface).borderTopLeftRadius;
    expect(radius).not.toBe('0px');
    const media = getComputedStyle(part(surface, 'media'));
    expect([media.borderTopLeftRadius, media.overflow]).toEqual([radius, 'clip']);

    const button = surface.querySelector('button')!;
    button.focus();
    for (let box = button.parentElement; box !== surface.parentElement; box = box!.parentElement) {
      expect(getComputedStyle(box!).overflow).toBe('visible');
    }
  });
});

describe('the media region', () => {
  it('stops clipping while a link in it has the focus', async () => {
    const surface = await mounted((host) => {
      host.innerHTML = `<sb-card style="width: 300px"><div data-card-media><a href="#photo">
        <img src="${picture}" alt="Photo"></a></div><div data-card-body>Body</div></sb-card>`;
    });
    const media = part(surface, 'media');
    expect(getComputedStyle(media).overflow).toBe('clip');

    surface.querySelector('a')!.focus({ focusVisible: true } as FocusOptions);

    expect(getComputedStyle(media).overflow).toBe('visible');
  });

  it('rounds the bottom corners when it is the last region', async () => {
    const surface = await mounted((host) => {
      host.innerHTML = `<sb-card style="width: 300px"><div data-card-body>Body</div>
        <img data-card-media src="${picture}" alt=""></sb-card>`;
    });
    const style = getComputedStyle(part(surface, 'media'));

    expect(style.borderTopLeftRadius).toBe('0px');
    expect(style.borderBottomLeftRadius).toBe(getComputedStyle(surface).borderBottomLeftRadius);
  });
});

describe('card() with a region that shows nothing', () => {
  /** The regions of the card, each with its text. */
  function regionsOf(...args: Parameters<typeof card>): string[] {
    const host = document.createElement('div');
    document.body.append(host);
    render(card(...args), host);
    const found = host.querySelectorAll(
      '[data-card-media], [data-card-header], [data-card-body], [data-card-footer]'
    );
    return [...found].map(
      (region) => `${region.getAttributeNames().join()}: ${region.textContent}`
    );
  }

  it.each([[null], [''], [false], [true], [undefined], [nothing]])(
    'leaves out a region and a body of %s',
    (empty) => {
      for (const name of ['footer', 'header', 'media']) {
        expect(regionsOf({ [name]: empty }, 'Body'), name).toEqual([]);
      }
      expect(regionsOf({ header: 'Title' }, empty)).toEqual(['data-card-header: Title']);
    }
  );

  it('keeps the number 0, and a body with one child that shows', () => {
    expect(regionsOf({ footer: 0 }, null, 'Body')).toEqual([
      'data-card-body: Body',
      'data-card-footer: 0',
    ]);
  });
});

describe('a card without regions', () => {
  it.each(sizes)('keeps its padding and what is in it, size %s', async (size, padding) => {
    const surface = await mounted((host) => (host.innerHTML = plain(size)));
    const text = getComputedStyle(surface.querySelector('p')!);

    expect(getComputedStyle(surface).padding).toBe(padding);
    expect(getComputedStyle(surface).overflow).toBe('visible');
    expect([text.margin, text.padding, text.borderTopWidth]).toEqual(['16px 0px', '0px', '0px']);
  });
});

describe.runIf(server.browser === 'chromium')('in forced colors', () => {
  afterEach(async () => {
    await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  });

  it('draws the line above the footer as it draws the border of the card', async () => {
    await cdp().send('Emulation.setEmulatedMedia', {
      features: [{ name: 'forced-colors', value: 'active' }],
    });
    const surface = await mounted((host) => (host.innerHTML = regions()));
    const footer = getComputedStyle(part(surface, 'footer'));

    expect(matchMedia('(forced-colors: active)').matches).toBe(true);
    expect([footer.borderTopWidth, footer.borderTopStyle]).toEqual(['1px', 'solid']);
    expect(footer.borderTopColor).toBe(getComputedStyle(surface).borderTopColor);
    expect(footer.borderTopColor).not.toBe(getComputedStyle(surface).backgroundColor);
  });

  it.each(['info', 'warning', 'destructive'] as const)(
    'underlines the text of a card with the tone %s, and no control in its footer',
    async (tone) => {
      await cdp().send('Emulation.setEmulatedMedia', {
        features: [{ name: 'forced-colors', value: 'active' }],
      });
      const surface = await mounted((host) =>
        render(card({ footer: html`<button>Open</button>`, header: 'Title', tone }, 'Body'), host)
      );
      const line = (element: Element): string => getComputedStyle(element).textDecorationLine;

      expect([line(part(surface, 'header')), line(part(surface, 'body'))]).toEqual([
        'underline',
        'underline',
      ]);
      // An underline of any box around the button would be drawn through its text.
      expect([line(part(surface, 'footer')), line(surface)]).toEqual(['none', 'none']);
      const whole = await mounted((host) => render(card({ tone }, 'Text'), host));
      expect(line(whole)).toBe('underline');
    }
  );
});

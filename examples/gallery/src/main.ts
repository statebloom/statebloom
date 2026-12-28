// The gallery page. public/theme.js has already set <html data-theme> from `?theme=`; this module
// loads the stylesheets, then renders the table of contents and one <section> per module in
// ./sections/ (see catalog.ts).
//
// Stylesheet order: the package's prebuilt stylesheet (tokens, variants and every utility class the
// primitives emit), then the optional Catppuccin themes, which must come after the tokens, then the
// page's own layout.
import '@statebloom/ui/styles.css';
import '@statebloom/ui/themes/catppuccin.css';
import './gallery.css';
import { html, render } from '@statebloom/view';
import { GALLERY_GROUPS, orderSections, sectionModules } from './catalog.js';
import { registerGalleryIcons } from './icons.js';
import { DEMO_CLASS, sectionFrame } from './frame.js';
import type { GallerySection } from './section.js';

// Before any section renders: `icon()` looks a name up when the template is built.
registerGalleryIcons();

const sections = orderSections(Object.values(sectionModules).map((module) => module.section));

// `?section=<id>` renders that one section; public/theme.js has marked <html> so the page chrome is
// hidden (gallery.css). An id no section has shows the whole gallery.
const requested = new URLSearchParams(location.search).get('section');
const only = sections.find((section) => section.id === requested);
if (only === undefined) delete document.documentElement.dataset.view;
const shown = only === undefined ? sections : [only];

function tableOfContents(): unknown {
  return GALLERY_GROUPS.map((group) => {
    const members = sections.filter((section) => section.group === group);
    if (members.length === 0) return null;
    return html`<div class="gallery-toc-group">
      <h3>${group}</h3>
      <ul>
        ${members.map((section) => html`<li><a href=${`#${section.id}`}>${section.title}</a></li>`)}
      </ul>
    </div>`;
  });
}

/**
 * Renders one demo into `host`. A section that throws gets a short message in place of its demo and
 * an error in the console (which the browser check fails on); the rest of the page still renders.
 */
function renderDemo(section: GallerySection, host: HTMLElement): void {
  try {
    render(section.render(), host);
  } catch (error) {
    console.error(`gallery: section "${section.id}" failed to render.`, error);
    const message = document.createElement('p');
    message.className = 'gallery-error';
    message.textContent = `This section failed to render: ${error instanceof Error ? error.message : String(error)}`;
    // A fresh container: a render that threw part-way may have left markup and lit state behind.
    const fallback = document.createElement('div');
    fallback.className = DEMO_CLASS;
    fallback.append(message);
    host.replaceWith(fallback);
  }
}

const toc = document.getElementById('gallery-toc');
const main = document.getElementById('gallery-main');
if (!toc || !main) throw new Error('gallery: index.html lacks #gallery-toc or #gallery-main.');

render(tableOfContents(), toc);
render(shown.map(sectionFrame), main);
const hosts = main.querySelectorAll<HTMLElement>(`.${DEMO_CLASS}`);
shown.forEach((section, index) => renderDemo(section, hosts.item(index)));

// The choice of light, dark or system theme. It writes <html data-theme>, which every token follows,
// and stores the choice for public/theme.js, which applies it on the next load.
import { defineView, html } from '@statebloom/view';
import { formClasses } from '@statebloom/view/forms';

const THEMES = [
  { label: 'System', value: 'system' },
  { label: 'Light', value: 'light' },
  { label: 'Dark', value: 'dark' },
];

function setTheme(event: Event): void {
  const theme = (event.currentTarget as HTMLSelectElement).value;
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem('theme', theme);
  } catch {
    // The browser blocks storage for this site: the choice lasts until the page is reloaded.
  }
}

export const ThemeSwitch = defineView({
  tag: 'sb-theme-switch',
  state: () => ({}),
  template: () => html`
    <label class="theme-switch">
      Theme
      <select class=${formClasses.select} @change=${setTheme}>
        ${THEMES.map(
          ({ label, value }) =>
            html`<option
              value=${value}
              ?selected=${value === document.documentElement.dataset.theme}
            >
              ${label}
            </option>`
        )}
      </select>
    </label>
  `,
});

declare global {
  interface HTMLElementTagNameMap {
    'sb-theme-switch': HTMLElement;
  }
}

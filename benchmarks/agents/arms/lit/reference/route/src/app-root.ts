import { html, LitElement } from 'lit';
import { customElement, state } from 'lit/decorators.js';

interface Person {
  id: string;
  name: string;
  role: string;
}

@customElement('app-root')
export class AppRoot extends LitElement {
  @state() private people: readonly Person[] | undefined;
  @state() private path = location.pathname;

  override connectedCallback() {
    super.connectedCallback();
    void fetch('/api/people')
      .then((response) => response.json())
      .then((people) => (this.people = people));
    window.addEventListener('popstate', () => void this.show());
  }

  private async show() {
    this.path = location.pathname;
    await this.updateComplete;
    this.renderRoot.querySelector('h1')?.focus();
  }

  private follow(event: MouseEvent) {
    const link = (event.target as Element).closest('a');
    if (link === null || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    history.pushState(null, '', link.href);
    void this.show();
  }

  private page() {
    if (this.people === undefined) return { body: html``, heading: 'Loading' };
    const all = html`<a href="/">All people</a>`;
    if (this.path === '/') {
      const links = this.people.map(
        ({ id, name }) => html`<li><a href=${`/people/${id}`}>${name}</a></li>`
      );
      return {
        body: html`<ul>
          ${links}
        </ul>`,
        heading: 'People',
      };
    }
    const person = this.people.find(({ id }) => this.path === `/people/${id}`);
    if (person === undefined) return { body: all, heading: 'Page not found' };
    return {
      body: html`<p>${person.role}</p>
        ${all}`,
      heading: person.name,
    };
  }

  override render() {
    const { body, heading } = this.page();
    document.title = `${heading} · Directory`;
    return html`<main @click=${this.follow}>
      <h1 tabindex="-1">${heading}</h1>
      ${body}
    </main>`;
  }
}

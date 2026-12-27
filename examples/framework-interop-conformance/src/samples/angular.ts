// The samples of the "Coming from Angular" page, compiled by Angular at run time. The page reads the
// marked blocks, and samples.test.ts runs them.
import { afterNextRender, Component, CUSTOM_ELEMENTS_SCHEMA, Input, signal } from '@angular/core';

// docgen-example:start form
@Component({
  selector: 'app-profile',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <form>
      <sb-input
        label="Name"
        name="name"
        [defaultValue]="user.name"
        (change)="save($event.target.value)"
      ></sb-input>
      <sb-input
        label="Search"
        [value]="query()"
        (input)="query.set($event.target.value)"
      ></sb-input>
      <button type="button" (click)="query.set('')">Clear</button>
      <sb-pagination
        [page]="page()"
        [pageCount]="8"
        (page-change)="page.set($event.detail.page)"
      ></sb-pagination>
      <output>Page {{ page() }}</output>
    </form>
  `,
})
export class ProfileForm {
  @Input() user = { name: '' };
  @Input() save: (name: string) => void = () => {};
  readonly query = signal('');
  readonly page = signal(1);
}
// docgen-example:end form

// docgen-example:start hydration
@Component({
  selector: 'app-email',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <sb-input [attr.defer-hydration]="hydrated() ? null : ''">
      <label>Email <input name="email" type="email" /></label>
    </sb-input>
  `,
})
export class EmailField {
  readonly hydrated = signal(false);

  constructor() {
    afterNextRender(() => this.hydrated.set(true));
  }
}
// docgen-example:end hydration

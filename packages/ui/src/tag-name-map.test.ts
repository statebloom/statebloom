// The default-prefix tags of this package resolve on `HTMLElementTagNameMap`. The type
// assertions are enforced by `tsc` (this package's tsconfig covers its test files); the runtime half
// proves `createElement` returns an upgraded instance of the class the map names.
import './test-setup.js';
import { describe, expect, it } from 'vitest';
import type { AppShellElement } from './app-shell.js';
import type { AvatarElement } from './avatar.js';
import type { BadgeElement } from './badge.js';
import type { BreadcrumbElement } from './breadcrumb.js';
import type { ButtonElement } from './button.js';
import type { CardElement } from './card.js';
import type { CheckboxGroupElement } from './checkbox-group.js';
import type { ConflictNoticeElement } from './conflict-notice.js';
import type { DataListElement } from './data-list.js';
import type { CalloutElement } from './callout.js';
import type { EmptyStateElement } from './empty-state.js';
import type { ErrorStateElement } from './error-state.js';
import type { ItemElement } from './item.js';
import type { PaginationElement } from './pagination.js';
import type { ProgressElement } from './progress.js';
import type { RejectNoticeElement } from './reject-notice.js';
import type { SideNavElement } from './side-nav.js';
import type { SkeletonElement } from './skeleton.js';
import type { SparklineElement } from './sparkline.js';
import type { SpinnerElement } from './spinner.js';
import type { SyncStatusElement } from './sync-status.js';
import { CheckboxElement, defineCheckbox } from './checkbox.js';
import type { DatePickerElement } from './date-picker.js';
import type { DeclarativeFormElement } from './forms/declarative-form-element.js';
import type { FileInputElement } from './file-input.js';
import type { NumberInputElement } from './number-input.js';
import type { OtpInputElement } from './otp-input.js';
import type { InputElement } from './input.js';
import type { SliderElement } from './slider.js';
import type { SwitchElement } from './switch.js';
import type { TabsElement } from './tabs.js';
import type { TextareaElement } from './textarea.js';

type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

describe('HTMLElementTagNameMap', () => {
  it('every default-prefix tag resolves to its element class', () => {
    const checks: readonly boolean[] = [
      true satisfies Equals<HTMLElementTagNameMap['sb-app-shell'], AppShellElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-side-nav'], SideNavElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-avatar'], AvatarElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-badge'], BadgeElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-breadcrumb'], BreadcrumbElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-button'], ButtonElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-card'], CardElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-checkbox-group'], CheckboxGroupElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-conflict-notice'], ConflictNoticeElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-data-list'], DataListElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-callout'], CalloutElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-empty-state'], EmptyStateElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-error-state'], ErrorStateElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-item'], ItemElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-pagination'], PaginationElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-progress'], ProgressElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-reject-notice'], RejectNoticeElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-skeleton'], SkeletonElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-sparkline'], SparklineElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-spinner'], SpinnerElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-sync-status'], SyncStatusElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-checkbox'], CheckboxElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-date-picker'], DatePickerElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-declarative-form'], DeclarativeFormElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-input'], InputElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-file-input'], FileInputElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-number-input'], NumberInputElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-otp-input'], OtpInputElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-slider'], SliderElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-switch'], SwitchElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-tabs'], TabsElement>,
      true satisfies Equals<HTMLElementTagNameMap['sb-textarea'], TextareaElement>,
    ];
    expect(checks).not.toContain(false);
  });

  it('createElement on a mapped tag is typed as the element, with no cast', () => {
    defineCheckbox();
    const el: CheckboxElement = document.createElement('sb-checkbox');
    expect(el).toBeInstanceOf(CheckboxElement);
  });
});

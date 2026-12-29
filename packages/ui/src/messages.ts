// The groups this package adds to the message catalog of `@statebloom/view/messages`, which explains how
// an application translates them. Types only: the English of a group is in the module of its element.
//
// `MessageCatalog` is exported here again because the import is what brings these groups into it: a
// translation that takes the type from `@statebloom/ui/messages` covers both packages.
import type { MessageCatalog } from '@statebloom/view/messages';

export type { MessageCatalog };

/** Text of `breadcrumb()` and `<sb-breadcrumb>`. */
export interface BreadcrumbMessages {
  /** Accessible name of the navigation landmark. */
  readonly label: string;
}

/** Text of `<sb-app-shell>`. */
export interface AppShellMessages {
  /** Accessible name of the button that opens the navigation when the shell is narrow. */
  readonly menu: string;
}

/** Text of `callout()` and `<sb-callout>`. The tone words are hidden and read before the title. */
export interface CalloutMessages {
  /** Before the title of a `destructive` callout. */
  readonly destructive: string;
  /** The close button. */
  readonly dismiss: string;
  readonly info: string;
  /** Before the title of a `neutral` callout. */
  readonly neutral: string;
  readonly success: string;
  readonly warning: string;
}

/** Text of `checkboxGroup()` and `<sb-checkbox-group>`. */
export interface CheckboxGroupMessages {
  /** Hidden text at the end of the name of a required group. */
  readonly required: string;
  /** The checkbox that checks every item. */
  readonly selectAll: string;
}

/** Text of `<sb-date-picker>`. Dates arrive formatted for the picker's locale. */
export interface DatePickerMessages {
  /** The button that opens the calendar, and what the picker shows without a date. */
  readonly chooseDate: string;
  /** The button that clears the selection. */
  readonly clear: string;
  /** Label of the field for the end of a range. */
  readonly end: string;
  /** Always shown under a text field: how to write a date. */
  readonly formatHint: string;
  /** Shown when one end of a typed range is missing. */
  readonly incompleteRange: string;
  /** Shown when typed text is not a date. */
  readonly invalidFormat: string;
  /** Hidden description of a picker that the page marked invalid without a message. */
  readonly invalidValue: string;
  /** The preset for the last `days` days. */
  readonly lastDays: (days: number) => string;
  /** The button that shows the next month. */
  readonly nextMonth: string;
  /** Shown when a date is outside `min` and `max`. A limit that is not set is `null`; at least one
   * is set. */
  readonly outOfRange: (limits: {
    readonly max: string | null;
    readonly min: string | null;
  }) => string;
  /** Placeholder of a text field. */
  readonly placeholder: string;
  /** The button that shows the previous month. */
  readonly previousMonth: string;
  /** Spoken when a range is chosen. */
  readonly rangeSelected: (start: string, end: string) => string;
  /** Shown when a typed range ends before it starts. */
  readonly reversedRange: string;
  /** Label of the field for the start of a range. */
  readonly start: string;
  /** The preset for the current month until today. */
  readonly thisMonth: string;
  /** The preset for today. */
  readonly today: string;
}

/** Text of `<sb-declarative-form>`, beside the form group. */
export interface DeclarativeFormMessages {
  /** The Cancel button. */
  readonly cancel: string;
  /** Shown when a required select has no choice. */
  readonly chooseOption: string;
  /** Shown when the text of a number field is not a number. */
  readonly enterNumber: string;
  /** Hidden text after the name of a required group of checkboxes. */
  readonly required: string;
}

/** Text of `<sb-file-input>`. A name has visible signs for its control and direction characters. */
export interface FileInputMessages {
  /** Shown and spoken when the application reports that a file was not sent. */
  readonly failed: (name: string, message: string) => string;
  /** Shown when a folder was dropped. */
  readonly folder: (name: string) => string;
  /** The button beside a file. */
  readonly remove: string;
  /** Accessible name of that button. Contains `remove`. */
  readonly removeFile: (name: string) => string;
  /** Shown and spoken when a file is larger than `max-size`, which arrives as a text such as `5 MB`. */
  readonly tooLarge: (name: string, limit: string) => string;
  /** Shown and spoken for each file after the first `limit`. */
  readonly tooMany: (name: string, limit: number) => string;
  /** Shown and spoken when the application reports that a file has arrived. */
  readonly uploaded: (name: string) => string;
  /** Name of the progress bar, spoken when the application starts to send a file. */
  readonly uploading: (name: string) => string;
  /** Shown and spoken when a file is not one of `types`, the entries of `accept`. */
  readonly wrongType: (name: string, types: readonly string[]) => string;
}

/** Text of `<sb-number-input>`. Numbers arrive as text in the format of the field. */
export interface NumberInputMessages {
  /** Accessible name of the button that makes the number smaller. `label` is the label of the field, or
   * `''` when it has none of its own. */
  readonly decrease: (label: string) => string;
  /** Accessible name of the button that makes the number larger. */
  readonly increase: (label: string) => string;
  /** Shown when the text is not a number. `example` is one in the format of the field. */
  readonly notANumber: (example: string) => string;
  /** The number is between two steps. `nearest` has the valid numbers next to it, one or two. */
  readonly offStep: (nearest: readonly string[]) => string;
  /** The number is outside of the limits, of which one can be `null`. */
  readonly outOfRange: (limits: {
    readonly max: string | null;
    readonly min: string | null;
  }) => string;
}

/** Text of `pagination()` and `<sb-pagination>`. */
export interface PaginationMessages {
  /** Shown in place of the page buttons where there is little room. */
  readonly compactPage: (page: number, pageCount: number) => string;
  /** Accessible name of the navigation landmark. */
  readonly label: string;
  /** The Next button. */
  readonly next: string;
  /** Accessible name of the Next button. Contains `next`. */
  readonly nextPage: string;
  /** Accessible name of the button of a page, which shows the number. */
  readonly page: (page: number) => string;
  /** The Previous button. */
  readonly previous: string;
  /** Accessible name of the Previous button. Contains `previous`. */
  readonly previousPage: string;
}

/** Text of `conflictNotice()` and `<sb-conflict-notice>`. */
export interface ConflictNoticeMessages {
  /** Spoken politely when `count` conflicts are newly listed. */
  readonly announce: (count: number) => string;
  /** The text of a conflict when there is no `describe`. */
  readonly conflict: string;
  /** The same for a delete. */
  readonly deleteConflict: string;
  /** Shown for a field without a value. */
  readonly empty: string;
  /** The button that writes the user's change again. */
  readonly keepMine: string;
  /** Accessible name of the list. */
  readonly label: string;
  /** Before the user's value of a field. */
  readonly mine: string;
  /** Before the server's value of a field. */
  readonly theirs: string;
  /** The button that takes the server's version. */
  readonly useTheirs: string;
}

/** Text of `rejectNotice()` and `<sb-reject-notice>`. */
export interface RejectNoticeMessages {
  /** Spoken politely when `count` writes are newly listed. */
  readonly announce: (count: number) => string;
  /** The Discard button. */
  readonly discard: string;
  /** Accessible name of the list. */
  readonly label: string;
  /** The text of a refused write when there is no `describe`. */
  readonly refused: string;
  /** The Retry button. */
  readonly retry: string;
  /** The text of an unanswered write when there is no `describe`. */
  readonly unanswered: string;
}

/** Text of `<sb-slider>`. */
export interface SliderMessages {
  /** Name of the lower thumb of a range, spoken after the slider's own name. */
  readonly lower: string;
  /** Name of the upper thumb. */
  readonly upper: string;
}

/** Text of `spinner()` and `<sb-spinner>`. */
export interface SpinnerMessages {
  /** Spoken when the spinner appears. */
  readonly label: string;
}

/** Text of `syncStatus()` and `<sb-sync-status>`. */
export interface SyncStatusMessages {
  /** Shown while offline, with the number of writes waiting. */
  readonly offline: (pending: number) => string;
  /** Shown while a failed attempt is retried. */
  readonly retrying: (retrying: number) => string;
  /** Shown while writes are on their way. */
  readonly saving: (pending: number) => string;
  /** Shown when writes were not sent after the retry cap. */
  readonly stalled: (unanswered: number) => string;
  /** Not shown; spoken when the writes are saved after being offline, retried or not sent. */
  readonly synced: string;
}

declare module '@statebloom/view/messages' {
  interface MessageCatalog {
    readonly appShell: AppShellMessages;
    readonly breadcrumb: BreadcrumbMessages;
    readonly callout: CalloutMessages;
    readonly checkboxGroup: CheckboxGroupMessages;
    readonly conflictNotice: ConflictNoticeMessages;
    readonly datePicker: DatePickerMessages;
    readonly declarativeForm: DeclarativeFormMessages;
    readonly fileInput: FileInputMessages;
    readonly numberInput: NumberInputMessages;
    readonly pagination: PaginationMessages;
    readonly rejectNotice: RejectNoticeMessages;
    readonly slider: SliderMessages;
    readonly spinner: SpinnerMessages;
    readonly syncStatus: SyncStatusMessages;
  }
}

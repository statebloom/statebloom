// A complete translation: the example the docs link to, and the text `messages.test.ts` looks for. `tsc`
// fails here when a message is added to the catalog or changes its parameters. Not published: an
// application brings its own.
import type { MessageCatalog } from './messages.js';

const changes = (count: number): string => (count === 1 ? '1 Änderung' : `${count} Änderungen`);

export const de: MessageCatalog = {
  appShell: { menu: 'Menü' },
  breadcrumb: { label: 'Navigationspfad' },
  callout: {
    destructive: 'Fehler',
    dismiss: 'Schließen',
    info: 'Information',
    neutral: 'Hinweis',
    success: 'Erfolg',
    warning: 'Warnung',
  },
  checkboxGroup: { required: 'erforderlich', selectAll: 'Alle auswählen' },
  combobox: {
    empty: 'Keine Treffer',
    more: (count) => `${count} weitere`,
    results: (count) => `${count} Treffer`,
  },
  command: {
    empty: 'Keine passenden Befehle',
    more: (count) => `${count} weitere Befehle`,
    results: (count) => (count === 1 ? '1 Befehl' : `${count} Befehle`),
  },
  datePicker: {
    chooseDate: 'Datum wählen',
    clear: 'Löschen',
    end: 'Ende',
    formatHint: 'Format: TT.MM.JJJJ (zum Beispiel 20.06.2026).',
    incompleteRange: 'Geben Sie Anfang und Ende ein.',
    invalidFormat: 'Geben Sie ein Datum im Format TT.MM.JJJJ ein.',
    invalidValue: 'Ungültig',
    lastDays: (days) => `Letzte ${days} Tage`,
    nextMonth: 'Nächster Monat',
    outOfRange: ({ max, min }) => {
      if (min === null) return `Geben Sie ein Datum bis ${max} ein.`;
      return max === null
        ? `Geben Sie ein Datum ab ${min} ein.`
        : `Geben Sie ein Datum zwischen ${min} und ${max} ein.`;
    },
    placeholder: 'TT.MM.JJJJ',
    previousMonth: 'Voriger Monat',
    rangeSelected: (start, end) => `Ausgewählter Zeitraum: ${start} bis ${end}`,
    reversedRange: 'Das Ende muss am oder nach dem Anfang liegen.',
    start: 'Anfang',
    thisMonth: 'Dieser Monat',
    today: 'Heute',
  },
  declarativeForm: {
    cancel: 'Abbrechen',
    chooseOption: 'Wählen Sie eine Option.',
    enterNumber: 'Geben Sie eine Zahl ein.',
    required: 'erforderlich',
  },
  fieldArray: {
    add: 'Hinzufügen',
    remove: 'Entfernen',
    removeItem: (position) => `Eintrag ${position} entfernen (Entfernen)`,
  },
  fileInput: {
    failed: (name, message) => `„${name}“ wurde nicht hochgeladen. ${message}`,
    folder: (name) => `„${name}“ ist ein Ordner. Wählen Sie stattdessen die Dateien darin.`,
    remove: 'Entfernen',
    removeFile: (name) => `${name} entfernen`,
    tooLarge: (name, limit) => `„${name}“ ist zu groß. Eine Datei darf bis zu ${limit} haben.`,
    tooMany: (name, limit) =>
      limit === 1
        ? `„${name}“ ist eine Datei zu viel. Wählen Sie nur 1 Datei.`
        : `„${name}“ überschreitet die Grenze von ${limit} Dateien.`,
    uploaded: (name) => `${name} hochgeladen`,
    uploading: (name) => `${name} wird hochgeladen`,
    wrongType: (name, types) =>
      `„${name}“ hat keinen zulässigen Typ. Zulässig: ${types.join(', ')}.`,
  },
  form: {
    invalid: (field, issue) => issue.message || (field === '' ? '' : `${field} ist ungültig.`),
    saveFailed: 'Die Änderungen wurden nicht gespeichert. Prüfen Sie das Formular.',
    validationSummary: 'Prüfen Sie die markierten Felder.',
  },
  formErrorSummary: { title: 'Bitte prüfen Sie Folgendes' },
  grid: {
    row: (position, count) => `Zeile ${position} von ${count}`,
    selectAll: 'Alle Zeilen auswählen',
    selectRow: (name) => `${name} auswählen`,
  },
  numberInput: {
    decrease: (label) => (label === '' ? 'Verringern' : `${label} verringern`),
    increase: (label) => (label === '' ? 'Erhöhen' : `${label} erhöhen`),
    notANumber: (example) => `Geben Sie eine Zahl ein, zum Beispiel ${example}.`,
    offStep: (nearest) => `Geben Sie ${nearest.join(' oder ')} ein.`,
    outOfRange: ({ max, min }) => {
      if (min === null) return `Geben Sie höchstens ${max} ein.`;
      return max === null
        ? `Geben Sie mindestens ${min} ein.`
        : `Geben Sie eine Zahl von ${min} bis ${max} ein.`;
    },
  },
  overlay: { close: 'Dialog schließen' },
  pagination: {
    compactPage: (page, pageCount) => `Seite ${page} von ${pageCount}`,
    label: 'Seitennavigation',
    next: 'Weiter',
    nextPage: 'Weiter zur nächsten Seite',
    page: (page) => `Seite ${page}`,
    previous: 'Zurück',
    previousPage: 'Zurück zur vorigen Seite',
  },
  rejectNotice: {
    announce: (count) => `Nicht gespeichert: ${changes(count)}.`,
    discard: 'Verwerfen',
    label: 'Nicht gespeicherte Änderungen',
    refused: 'Eine Änderung wurde nicht gespeichert. Der Server hat sie abgelehnt.',
    retry: 'Erneut versuchen',
    unanswered: 'Eine Änderung ist noch nicht gespeichert. Der Server hat nicht geantwortet.',
  },
  resizable: { decrease: 'Verkleinern', increase: 'Vergrößern' },
  slider: { lower: 'Minimum (von)', upper: 'Maximum (bis)' },
  spinner: { label: 'Wird geladen' },
  syncStatus: {
    offline: (pending, mayBeDeleted) => {
      if (pending === 0) {
        return mayBeDeleted
          ? 'Offline. Änderungen sind auf diesem Gerät gespeichert, der Browser kann sie aber löschen.'
          : 'Offline. Änderungen bleiben auf diesem Gerät.';
      }
      const waiting = `Offline. Ausstehend: ${changes(pending)}.`;
      return mayBeDeleted ? `${waiting} Der Browser kann sie bis dahin löschen.` : waiting;
    },
    retrying: () => 'Der Server hat nicht geantwortet. Neuer Versuch läuft.',
    saving: (pending) => `Wird gespeichert: ${changes(pending)}.`,
    stalled: (unanswered) => `Nicht gesendet: ${changes(unanswered)}.`,
    synced: 'Alle Änderungen gespeichert.',
  },
  table: { sort: 'Zum Sortieren aktivieren' },
  toaster: { dismiss: 'Schließen', region: 'Benachrichtigungen' },
};

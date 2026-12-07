// The 12-hour clock, in one place: the product never shows military time. A fixed English locale
// keeps the words the same on every machine, and tests can read them exactly.
const TIME = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const WEEKDAY = new Intl.DateTimeFormat('en-US', { weekday: 'short' });

// Some ICU versions put a narrow no-break space before AM/PM; a plain space reads the same
// everywhere and keeps the text stable.
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, ' ');

/** "6:35 PM": a clock time. */
export const clock = (d: Date | string | number): string => plain(TIME.format(new Date(d)));

/** "8 Nov, 6:35 PM": a day and a clock time, for a stamp in a list. */
export const dayClock = (d: Date | string | number): string =>
  `${DAY.format(new Date(d))}, ${clock(d)}`;

/** "Mon": the short weekday. */
export const weekday = (d: Date | string | number): string => plain(WEEKDAY.format(new Date(d)));

// The organizer as the last line of the description, so that other calendar apps, which do not
// know `X-WEB-CALENDAR-ORGANIZER`, show it as well. The line is the name between two dashes on
// each side (`--Sam Lee--`), after an empty line: no label, so it reads the same in every language,
// and the dashes show that the app wrote it. The app knows the name from the
// property, so it finds its line again by that name: it removes it before it shows or edits the
// description, and writes it anew on every save. If another app changed the line, it is no longer
// found and stays part of the text.

/** The line of a name: `--<name>--`. */
const lineOf = (name: string) => `--${name}--`

/** The description with the organizer's line as its last line; the text alone without a name. */
export function withOrganizerLine(description: string, name: string): string {
  const text = description.replace(/\s+$/, '')
  if (!name.trim()) return text
  const line = lineOf(name.trim())
  return text ? `${text}\n\n${line}` : line
}

/** The description without the line `withOrganizerLine` added for this name. */
export function withoutOrganizerLine(description: string, name: string | undefined): string {
  if (!name?.trim()) return description
  const line = lineOf(name.trim())
  const text = description.replace(/\r\n?/g, '\n').replace(/\s+$/, '')
  if (text === line) return ''
  const suffix = `\n\n${line}`
  return text.endsWith(suffix) ? text.slice(0, -suffix.length) : description
}

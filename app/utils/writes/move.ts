// Moving an event by dragging it (FR-36): what a drop or a resize in FullCalendar means as the
// time range an edit writes (`EventChanges.when`). Pure functions without Vue.
//
// FullCalendar reports where the event landed as `startStr` and `endStr`: a date for an all-day
// event, otherwise a date-time whose leading part is the wall-clock time in the display zone (the
// calendar runs in that zone), as `dateStr` of a click. The end is missing when FullCalendar has
// none, for example for an event moved from the all-day row into the hours: then the event keeps
// its length when it keeps its kind, and gets the default length when it changes kind.
import { Temporal } from 'temporal-polyfill'
import type { CalendarEvent } from '../../../shared/types/calendar'
import type { WallClockRange } from '../ical/write-types'

export interface DroppedTimes {
  /** FullCalendar's `event.startStr` after the drop. */
  start: string
  /** FullCalendar's `event.endStr`; empty when it has no end. */
  end: string
  allDay: boolean
}

const date = (text: string) => Temporal.PlainDate.from(text.slice(0, 10))
const dateTime = (text: string) => Temporal.PlainDateTime.from(text.slice(0, 16))
const minutes = (time: Temporal.PlainDateTime) => time.toString({ smallestUnit: 'minute' })

/** The time range the event has after the drop: display-zone wall clock, an all-day end exclusive. */
export function movedRange(
  original: Pick<CalendarEvent, 'start' | 'end' | 'allDay'>,
  dropped: DroppedTimes,
): WallClockRange {
  if (dropped.allDay) {
    const start = date(dropped.start)
    const days = original.allDay
      ? Math.max(1, date(original.start).until(date(original.end)).days)
      : 1
    const end = dropped.end ? date(dropped.end) : start.add({ days })
    return { start: start.toString(), end: end.toString(), allDay: true }
  }
  const start = dateTime(dropped.start)
  const length = original.allDay
    ? Temporal.Duration.from({ hours: 1 })
    : dateTime(original.start).until(dateTime(original.end))
  const end = dropped.end ? dateTime(dropped.end) : start.add(length)
  return { start: minutes(start), end: minutes(end), allDay: false }
}

/** The event is where it was: a drop back onto its own place changes nothing. */
export function isSameRange(
  original: Pick<CalendarEvent, 'start' | 'end' | 'allDay'>,
  range: WallClockRange,
): boolean {
  if (original.allDay !== range.allDay) return false
  const cut = (text: string) => (range.allDay ? text.slice(0, 10) : text.slice(0, 16))
  return cut(original.start) === cut(range.start) && cut(original.end) === cut(range.end)
}

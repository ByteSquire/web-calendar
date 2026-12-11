// The instants to load for the visible dates. The month grid also shows days of the neighbouring
// weeks, and a quick step to the previous or next period should find its data already loaded, so
// the visible range is widened by a week on both sides.
import type { Temporal } from 'temporal-polyfill'
import type { DateRange } from '../calendar-state'

export const LOAD_PADDING_DAYS = 7
/** The most a read ahead adds on each side: the length of a month view's grid. */
export const READ_AHEAD_MAX_DAYS = 42

/**
 * `[start, end)` as instants. `visible` is a range of dates in `timeZone` (the viewer's display
 * zone), the end exclusive; each date starts at that zone's local midnight (or at the first
 * instant of the day when a daylight-saving change skips midnight), so a day that is 23 or 25
 * hours long is measured correctly.
 */
export function loadRange(
  visible: DateRange,
  timeZone: string,
  paddingDays: number = LOAD_PADDING_DAYS,
): { start: Date; end: Date } {
  const startOf = (date: Temporal.PlainDate) =>
    new Date(date.toZonedDateTime(timeZone).epochMilliseconds)
  return {
    start: startOf(visible.start.subtract({ days: paddingDays })),
    end: startOf(visible.end.add({ days: paddingDays })),
  }
}

/** A string that changes exactly when the loaded range does (a `watch` source). */
export function rangeKey(visible: DateRange, timeZone: string): string {
  return `${visible.start.toString()}/${visible.end.toString()}@${timeZone}`
}

/**
 * The range read ahead, in the background, once the visible one is shown: one view's length more on
 * each side (a month view: 31 days; at most READ_AHEAD_MAX_DAYS), so that a step to the previous or next period is answered
 * from the cache. Radicale's time for a report hardly depends on the range (it reads the whole
 * collection), so one wider request costs about what one more step would.
 */
export function readAheadRange(visible: DateRange, timeZone: string): { start: Date; end: Date } {
  const days = visible.start.until(visible.end, { largestUnit: 'days' }).days
  // The month after a short one is longer (February, then March): a month view reads a whole
  // 31-day month more on each side, or every step out of a short month would miss the cache.
  const step = days >= 28 ? Math.max(days, 31) : Math.max(days, 1)
  return loadRange(visible, timeZone, LOAD_PADDING_DAYS + Math.min(step, READ_AHEAD_MAX_DAYS))
}

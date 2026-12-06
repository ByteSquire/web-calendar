// Search for events (FR-34): what a query matches, how the results are grouped, and the range of
// dates searched. Pure functions without Vue, so they run in plain Vitest; SearchDialog.vue and
// composables/useEventSearch.ts use them.
//
// A query is split into words; an event matches when every word is found somewhere in its title,
// place, description, categories, organizer, guests or the person who made it in this app (names
// and e-mail addresses). Case and accents do not matter ("muller" finds "Müller", "strasse" finds
// "Straße"), so a name typed without its special letters is found. "Mueller" does not find "Müller".
import { Temporal } from 'temporal-polyfill'
import type { CalendarEvent, EventPerson } from '../../shared/types/calendar'
import type { KeyValueStore } from './resources/updates'

/** At most this many characters of a query are used. */
export const SEARCH_QUERY_MAX = 200
/** At most this many words of a query are used. */
export const SEARCH_WORDS_MAX = 10

/** Lower case, without accents, ß as ss: the form both the query and the events are compared in. */
export function foldText(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/ß/g, 'ss')
}

/** The words of a query, folded; none for a query of only spaces. */
export function searchWords(query: string): string[] {
  return foldText(query.slice(0, SEARCH_QUERY_MAX))
    .split(/\s+/)
    .filter((word) => word !== '')
    .slice(0, SEARCH_WORDS_MAX)
}

function personText(person: EventPerson | undefined): string[] {
  return person ? [person.name ?? '', person.email ?? ''] : []
}

/** Everything of an event a query is matched against, folded into one text. */
export function searchableText(
  event: CalendarEvent,
  categoryNames: readonly string[] = [],
): string {
  return foldText(
    [
      event.title,
      event.location ?? '',
      event.description ?? '',
      ...(event.categoryNames ?? []),
      ...categoryNames,
      ...personText(event.organizer),
      ...personText(event.creator),
      ...(event.attendees ?? []).flatMap(personText),
    ].join('\n'),
  )
}

/** Every word is somewhere in the event; no words match nothing. */
export function matchesSearch(text: string, words: readonly string[]): boolean {
  return words.length > 0 && words.every((word) => text.includes(word))
}

export interface SearchResult {
  /** The occurrence the result stands for: the next one from now, or the last one. */
  event: CalendarEvent
  /** Part of a repeating event. */
  repeats: boolean
  /** How many occurrences of the series matched in the range. */
  matches: number
}

/** Where an event begins, comparable as text: dates and local date-times sort as they read. */
const startKey = (event: CalendarEvent) =>
  event.allDay ? `${event.start}T00:00` : event.start.slice(0, 16)

/** Where an event ends, the same way: an event still running counts as upcoming. */
const endKey = (event: CalendarEvent) =>
  event.allDay ? `${event.end}T00:00` : event.end.slice(0, 16)

/**
 * One result per event: the occurrences of a repeating event become one, at the next occurrence
 * that matched (from `now`, a local date-time in the display zone, `YYYY-MM-DDTHH:mm`), or at the
 * last one when all are past. Grouped after matching, so a changed occurrence that matches where
 * the series does not is still found. Upcoming results come first, soonest first; then the past
 * ones, the latest first.
 */
export function groupSearchResults(events: readonly CalendarEvent[], now: string): SearchResult[] {
  const groups = new Map<string, CalendarEvent[]>()
  for (const event of events) {
    const key = event.recurring ? `${event.calendarId}\u0000${event.uid}` : `id\u0000${event.id}`
    groups.set(key, [...(groups.get(key) ?? []), event])
  }
  const results = [...groups.values()].map((group): SearchResult => {
    const sorted = [...group].sort((a, b) => startKey(a).localeCompare(startKey(b)))
    const next = sorted.find((event) => endKey(event) > now)
    return {
      event: next ?? sorted[sorted.length - 1]!,
      repeats: group.some((event) => event.recurring === true),
      matches: group.length,
    }
  })
  const upcoming = results
    .filter((result) => endKey(result.event) > now)
    .sort((a, b) => startKey(a.event).localeCompare(startKey(b.event)))
  const past = results
    .filter((result) => endKey(result.event) <= now)
    .sort((a, b) => startKey(b.event).localeCompare(startKey(a.event)))
  return [...upcoming, ...past]
}

// ---- The range of dates searched -------------------------------------------------------------
// Kept in this browser as days before and after today, not as dates: a range set once moves on
// with the days, so it never ends up in the past.

export const SEARCH_RANGE_KEY = 'web-calendar:search-range'

/** The longest range: a longer one would read years of every calendar into the page. */
export const SEARCH_RANGE_MAX_DAYS = 3 * 366

export interface SearchRange {
  /** The first day searched. */
  from: Temporal.PlainDate
  /** The last day searched (included). */
  to: Temporal.PlainDate
}

/** One month back to one year ahead of `today`. */
export function defaultSearchRange(today: Temporal.PlainDate): SearchRange {
  return { from: today.subtract({ months: 1 }), to: today.add({ years: 1 }) }
}

/** What is wrong with a range, or null. */
export function checkSearchRange(range: SearchRange): 'order' | 'length' | null {
  if (Temporal.PlainDate.compare(range.from, range.to) > 0) return 'order'
  if (range.from.until(range.to).days + 1 > SEARCH_RANGE_MAX_DAYS) return 'length'
  return null
}

/** The range kept in this browser, around `today`; the default when none is kept or it is unusable. */
export function readSearchRange(
  store: KeyValueStore | null,
  today: Temporal.PlainDate,
): SearchRange {
  try {
    const parsed: unknown = JSON.parse(store?.getItem(SEARCH_RANGE_KEY) ?? 'null')
    if (parsed && typeof parsed === 'object') {
      const { back, ahead } = parsed as { back?: unknown; ahead?: unknown }
      if (Number.isInteger(back) && Number.isInteger(ahead)) {
        const range = {
          from: today.subtract({ days: back as number }),
          to: today.add({ days: ahead as number }),
        }
        if (checkSearchRange(range) === null) return range
      }
    }
  } catch {
    // Unreadable: the default.
  }
  return defaultSearchRange(today)
}

/** Keeps `range` as days around `today`; null forgets it (the default again). Storage may fail. */
export function writeSearchRange(
  store: KeyValueStore | null,
  today: Temporal.PlainDate,
  range: SearchRange | null,
): void {
  try {
    store?.setItem(
      SEARCH_RANGE_KEY,
      range === null
        ? 'null'
        : JSON.stringify({ back: range.from.until(today).days, ahead: today.until(range.to).days }),
    )
  } catch {
    // Not remembering only means the default range next time.
  }
}

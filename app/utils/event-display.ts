// Text for one event: the "when" line, status labels, the assistive label used by calendar entries
// and the detail model of the event sheet. Pure and without Nuxt, so it runs in plain Vitest
// (tests/fullcalendar.test.ts). Event times are wall-clock strings in the viewer's display zone (FR-29).
import { Temporal } from 'temporal-polyfill'
import type {
  Calendar,
  CalendarEvent,
  CalendarResource,
  Category,
  EventStatus,
  ResourceType,
} from '../../shared/types/calendar'
import { monthShort, weekdayShort } from './date-names'
import { N_, t, tc, tv } from './i18n'
import { convertEventTimes } from './time-zone'

/** Title shown instead of the real one when the details are hidden by access rules (FR-18). */
export const BUSY_TITLE = N_('Busy')

/**
 * Whether the busy times of a calendar may name it: a resource the viewer has in the sidebar, or a
 * calendar shared as "Busy times only". Neither name is a secret. Busy times hidden by other rules
 * name nothing, and a resource's busy time never names the calendar that booked it.
 */
export function namesBusyTimes(calendar: Pick<Calendar, 'type' | 'freeBusyOnly'> | undefined) {
  return calendar?.freeBusyOnly === true || calendar?.type === 'resource'
}

/** `Busy (Car A)`, or `Busy` without a name. */
export function busyTitle(sourceName?: string | null): string {
  return sourceName ? t('Busy ({name})', { name: sourceName }) : tv(BUSY_TITLE)
}

export const STATUS_LABELS = {
  confirmed: N_('Confirmed'),
  tentative: N_('Tentative'),
  cancelled: N_('Cancelled'),
} satisfies Record<EventStatus, string>

const pad = (value: number) => String(value).padStart(2, '0')

/** `Wed, 28 Oct 2026`. */
export function formatEventDate(date: Temporal.PlainDate): string {
  return t('{weekday}, {day} {month} {year}', {
    weekday: weekdayShort(date.dayOfWeek),
    day: date.day,
    month: monthShort(date.month),
    year: date.year,
  })
}

const formatTime = (time: Temporal.PlainDateTime) => `${pad(time.hour)}:${pad(time.minute)}`

export interface EventWhen {
  /** `Wed, 28 Oct 2026`, or `Wed, 28 Oct 2026 – Fri, 30 Oct 2026` for several all-day dates. */
  date: string
  /** `All day`, `09:00`, `09:00 – 09:30` or `22:00 – Thu, 29 Oct 2026, 02:00`. */
  time: string
}

/**
 * The date and time of an event, all-day aware. `joiner` separates the two ends of a range: the
 * visible text uses an en dash, the assistive label the word "to".
 */
export function describeEventWhen(
  event: Pick<CalendarEvent, 'start' | 'end' | 'allDay'>,
  joiner = '–',
): EventWhen {
  if (event.allDay) {
    const first = Temporal.PlainDate.from(event.start.slice(0, 10))
    const endExclusive = Temporal.PlainDate.from(event.end.slice(0, 10))
    const last =
      Temporal.PlainDate.compare(endExclusive, first) > 0
        ? endExclusive.subtract({ days: 1 })
        : first
    const date = last.equals(first)
      ? formatEventDate(first)
      : `${formatEventDate(first)} ${joiner} ${formatEventDate(last)}`
    return { date, time: t('All day') }
  }

  const start = Temporal.PlainDateTime.from(event.start.slice(0, 19))
  const end = Temporal.PlainDateTime.from(event.end.slice(0, 19))
  const date = formatEventDate(start.toPlainDate())
  if (Temporal.PlainDateTime.compare(end, start) <= 0) return { date, time: formatTime(start) }

  const startDate = start.toPlainDate()
  const endDate = end.toPlainDate()
  if (endDate.equals(startDate)) {
    return { date, time: `${formatTime(start)} ${joiner} ${formatTime(end)}` }
  }
  // An event that ends at midnight belongs to the day it starts on.
  const endsAtMidnight =
    end.hour === 0 && end.minute === 0 && endDate.equals(startDate.add({ days: 1 }))
  if (endsAtMidnight) return { date, time: `${formatTime(start)} ${joiner} 24:00` }
  return {
    date,
    time: `${formatTime(start)} ${joiner} ${formatEventDate(endDate)}, ${formatTime(end)}`,
  }
}

/** `Wed, 28 Oct 2026, 09:00 to 09:30`: one line for screen readers. */
export function describeEventWhenInWords(
  event: Pick<CalendarEvent, 'start' | 'end' | 'allDay'>,
): string {
  const when = describeEventWhen(event, t('to'))
  return `${when.date}, ${when.time}`
}

/**
 * Accessible name of a calendar entry: title, date and time, calendar, and the status when it is
 * not the usual one. Blocked events give the time only, unless `nameBlocked` (`namesBusyTimes`):
 * then they start with `Busy (<calendar>)`, as the entry does, and give the status.
 */
export function eventAssistiveLabel(
  event: Pick<CalendarEvent, 'title' | 'start' | 'end' | 'allDay' | 'status' | 'isBlocked'>,
  calendarName: string | undefined,
  options: { nameBlocked?: boolean } = {},
): string {
  const named = !event.isBlocked || options.nameBlocked === true
  const title = event.isBlocked ? busyTitle(named ? calendarName : null) : event.title
  const parts = [title, describeEventWhenInWords(event)]
  if (named) {
    if (calendarName && !event.isBlocked) {
      parts.push(t('Calendar {name}', { name: calendarName }))
    }
    if (event.status !== 'confirmed') parts.push(tv(STATUS_LABELS[event.status]).toLowerCase())
  }
  return parts.join(', ')
}

export interface EventDetailsLookups {
  calendarById: ReadonlyMap<string, Calendar>
  categoryById: ReadonlyMap<string, Category>
  resourceById: ReadonlyMap<string, CalendarResource>
  /** The loaded events, for the next occurrence of a series that a moved occurrence comes before. */
  events?: readonly CalendarEvent[]
}

const EVERY: Record<string, { one: string; many: string }> = {
  DAILY: { one: N_('Every day'), many: N_('Every {count} days') },
  WEEKLY: { one: N_('Every week'), many: N_('Every {count} weeks') },
  MONTHLY: { one: N_('Every month'), many: N_('Every {count} months') },
  YEARLY: { one: N_('Every year'), many: N_('Every {count} years') },
}
const WEEKDAY_CODES = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']
/** The rule parts `describeRepeatRule` puts into words; a rule with any other is not described. */
const DESCRIBED_PARTS = new Set(['FREQ', 'INTERVAL', 'BYDAY', 'COUNT', 'UNTIL', 'WKST'])

/**
 * A repeat rule in words: "Every week on Mon, Thu", "Every 2 months, 6 times", "Every year, until
 * Fri, 5 Nov 2027". Only the frequency, the interval, the weekdays of a weekly rule, COUNT and
 * UNTIL are put into words; any other rule (the last weekday of the month, a list of days of the
 * month) is "Repeating event", as a rule half told would mislead. The next date says the rest.
 */
export function describeRepeatRule(rule: string | undefined): string {
  const fallback = t('Repeating event')
  if (!rule) return fallback
  const parts = new Map(
    rule.split(';').flatMap((part) => {
      const [key, value] = part.split('=')
      return key && value !== undefined ? [[key.toUpperCase(), value.toUpperCase()] as const] : []
    }),
  )
  const every = EVERY[parts.get('FREQ') ?? '']
  if (!every || [...parts.keys()].some((key) => !DESCRIBED_PARTS.has(key))) return fallback
  const interval = Number(parts.get('INTERVAL') ?? '1')
  if (!Number.isInteger(interval) || interval < 1) return fallback
  let text = interval === 1 ? tv(every.one) : tv(every.many, { count: interval })

  const days = parts.get('BYDAY')
  if (days !== undefined) {
    const codes = days.split(',')
    if (parts.get('FREQ') !== 'WEEKLY' || codes.some((code) => !WEEKDAY_CODES.includes(code))) {
      return fallback
    }
    const names = WEEKDAY_CODES.filter((code) => codes.includes(code)).map((code) =>
      weekdayShort(WEEKDAY_CODES.indexOf(code) + 1),
    )
    text = t('{rule} on {days}', { rule: text, days: names.join(', ') })
  }

  const count = parts.get('COUNT')
  const until = parts.get('UNTIL')
  if (count !== undefined) {
    const times = Number(count)
    if (!Number.isInteger(times) || times < 1) return fallback
    text = tc('{rule}, once | {rule}, {count} times', times, { rule: text, count: times })
  } else if (until !== undefined) {
    const match = /^(\d{4})(\d{2})(\d{2})/.exec(until)
    if (!match) return fallback
    try {
      const date = Temporal.PlainDate.from(`${match[1]}-${match[2]}-${match[3]}`)
      text = t('{rule}, until {date}', { rule: text, date: formatEventDate(date) })
    } catch {
      return fallback
    }
  }
  return text
}

/** `Wed, 4 Nov 2026, 09:00`, or the date alone for an all-day start (display-zone wall clock). */
function formatStart(start: string): string {
  const date = formatEventDate(Temporal.PlainDate.from(start.slice(0, 10)))
  return start.length > 10 ? `${date}, ${start.slice(11, 16)}` : date
}

/**
 * The start of the next occurrence of the event's series: the one the reader found, or a loaded
 * occurrence of the same series that comes earlier (a moved one, which the reader's expansion does
 * not know). Null when neither is known.
 */
export function nextOccurrenceStart(
  event: Pick<CalendarEvent, 'calendarId' | 'uid' | 'href' | 'start' | 'nextStart'>,
  events: readonly CalendarEvent[] = [],
): string | null {
  let next = event.nextStart ?? null
  for (const other of events) {
    if (other.calendarId !== event.calendarId || other.uid !== event.uid) continue
    if (other.href !== event.href || other.isBlocked) continue
    if (other.start > event.start && (next === null || other.start < next)) next = other.start
  }
  return next
}

export interface EventDetails {
  id: string
  /** `Busy` for blocked events. */
  title: string
  blocked: boolean
  allDay: boolean
  when: EventWhen
  /**
   * The same time in the organization zone, when the viewer's zone differs from it and the event
   * has a time of day (FR-29). Null otherwise.
   */
  orgWhen: EventWhen | null
  status: EventStatus
  statusLabel: string
  /**
   * Null for unknown calendars and blocked events, except the busy times of a calendar shared as
   * "Busy times only". A resource's busy time names the resource instead.
   */
  calendar: { name: string; color: string } | null
  location: string | null
  /** Who organizes the event: the name, else the e-mail address. */
  organizer: string | null
  resource: { name: string; type: ResourceType; location: string | null } | null
  /** For an event of a repeating series: the rule in words and the next occurrence, if known. */
  repeat: { rule: string; next: string | null } | null
  /** Name of the calendar that booked the resource, when known. */
  bookedBy: string | null
  description: string | null
  categories: { id: string; name: string; color: string }[]
}

/** The viewer's display zone and the organization zone, both IANA names. */
export interface EventZones {
  display: string
  org: string
}

/**
 * What the event sheet shows. A blocked event reveals nothing but "Busy", the time and where the
 * busy time comes from when that is no secret (`namesBusyTimes`): the calendar shared as "Busy
 * times only", or the resource with its kind and place, never who booked it.
 */
export function buildEventDetails(
  event: CalendarEvent,
  lookups: EventDetailsLookups,
  zones?: EventZones,
): EventDetails {
  const base = {
    id: event.id,
    allDay: event.allDay,
    when: describeEventWhen(event),
    orgWhen:
      zones && !event.allDay && zones.display !== zones.org
        ? describeEventWhen(convertEventTimes(event, zones.display, zones.org))
        : null,
    status: event.status,
    statusLabel: tv(STATUS_LABELS[event.status]),
  }
  if (event.isBlocked) {
    const own = lookups.calendarById.get(event.calendarId)
    const named = namesBusyTimes(own)
    const resource =
      named && event.resourceId ? lookups.resourceById.get(event.resourceId) : undefined
    return {
      ...base,
      title: busyTitle(named ? (resource?.name ?? own?.name) : null),
      blocked: true,
      calendar: own?.freeBusyOnly ? { name: own.name, color: own.color } : null,
      location: null,
      organizer: null,
      resource: resource
        ? { name: resource.name, type: resource.type, location: resource.location ?? null }
        : null,
      repeat: null,
      bookedBy: null,
      description: null,
      categories: [],
    }
  }

  const calendar = lookups.calendarById.get(event.calendarId)
  const resource = event.resourceId ? lookups.resourceById.get(event.resourceId) : undefined
  const bookedBy = event.bookedByCalendarId
    ? lookups.calendarById.get(event.bookedByCalendarId)
    : undefined
  return {
    ...base,
    title: event.title,
    blocked: false,
    calendar: calendar ? { name: calendar.name, color: calendar.color } : null,
    location: event.location || null,
    organizer: event.organizer?.name || event.organizer?.email || null,
    resource: resource
      ? { name: resource.name, type: resource.type, location: resource.location ?? null }
      : null,
    repeat: event.recurring
      ? (() => {
          const next = nextOccurrenceStart(event, lookups.events)
          return {
            rule: describeRepeatRule(event.repeatRule),
            next: next ? formatStart(next) : null,
          }
        })()
      : null,
    bookedBy: bookedBy?.name ?? null,
    description: event.description || null,
    categories: event.categoryIds.flatMap((id) => {
      const category = lookups.categoryById.get(id)
      return category ? [{ id, name: category.name, color: category.color }] : []
    }),
  }
}

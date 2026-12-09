// Domain types shared by the UI and (later) the Nitro API.

export type CalendarType = 'caldav' | 'ical' | 'resource'

export type ResourceType = 'room' | 'car' | 'equipment'

export type EventStatus = 'confirmed' | 'tentative' | 'cancelled'

export type ViewIcon = 'calendar' | 'users' | 'layers' | 'shield' | 'star'

export interface CalendarUser {
  id: string
  /** OIDC subject; stable user key (design §5). */
  oidcSub?: string
  name: string
  email: string
  lastLoginAt?: string
}

export interface Calendar {
  /**
   * For live calendars the calendar's ref: `dav:<collection path>` for the built-in service
   * (for example `dav:/caldav/<sub>/<uuid>/`), `ics:<subscription id>` for an iCal subscription,
   * `ext:<account id>:<collection url>` for an external CalDAV account. The same string is
   * `calendar_prefs.calendar_ref` and the refs in `views.definition`.
   */
  id: string
  name: string
  type: CalendarType
  color: string
  /**
   * The colour without the viewer's own choice: the source's, else the palette's. `color` is the
   * viewer's choice when they made one (`/api/calendar-prefs`), else this.
   */
  ownColor?: string
  /** Initial sidebar toggle state. */
  defaultVisible: boolean
  ownerId?: string
  sourceUrl?: string
  caldavAccountId?: string
  /** Set when `type` is `resource`. */
  resourceType?: ResourceType
  /** The CalDAV collection URL (a path for the built-in service). */
  href?: string
  /** The viewer may not change events here (subscriptions, read-only shares). */
  readOnly?: boolean
  /**
   * The viewer sees the busy times only ("Busy times only", a free/busy share): its entries are
   * "Busy" blocks without titles, and a calendar link to it can show no more. Always read-only.
   */
  freeBusyOnly?: boolean
  /** The viewer may rename and delete the calendar from the sidebar (the server checks again). */
  manage?: CalendarManage
  /**
   * The person whose calendar it is, as the viewer knows them: the viewer for their own, the owner
   * of a person's calendar shared with them. Absent for the calendars of groups, subscriptions and
   * external accounts. A person filter falls back on it (`filterCalendarEvents`).
   */
  ownerName?: string
}

/**
 * Why the viewer may rename and delete a calendar: it is in their own home, or a group they manage
 * owns it (`calendarId` is its id on the server). Absent for everything else, which offers only the
 * viewer's own colour. `default` marks the viewer's default calendar, which is renamed but never
 * deleted (shared/utils/default-calendar.ts).
 */
export type CalendarManage =
  { kind: 'own'; default?: true } | { kind: 'group'; groupId: number; calendarId: number }

export interface CalendarResource {
  id: string
  /** The resource's own calendar. */
  calendarId: string
  name: string
  type: ResourceType
  location?: string
  capacity?: number
}

export interface Category {
  id: string
  name: string
  color: string
  /** Shared with everybody: only admins change it (the server checks). */
  shared?: boolean
}

export type FilterKind = 'text' | 'category' | 'status' | 'person' | 'recurring'

/** What a filter does with the events it matches: show only those, or hide them. */
export type FilterMode = 'only' | 'hide'

/**
 * A saved filter (FR-5). `value` is the text to look for (`text`), a category's name (`category`;
 * older filters may hold its id), an `EventStatus` (`status`) or a JSON list of people (`person`),
 * each a name, an address or `Name <address>` (app/utils/filters.ts).
 */
export interface CalendarFilter {
  id: string
  name: string
  kind: FilterKind
  value: string
  mode: FilterMode
}

/** A person as an event names them (ORGANIZER, or the creator the app records). */
export interface EventPerson {
  name?: string
  email?: string
}

export interface CalendarView {
  id: string
  name: string
  icon: ViewIcon
  /** Parsed `views.definition`: calendars in scope. */
  calendarIds: string[]
  isAdmin: boolean
  ownerId?: string
}

export interface CalendarEvent {
  id: string
  calendarId: string
  /** iCal UID (unique per calendar). */
  uid: string
  title: string
  /** ISO 8601 date (all-day) or local date-time (timed). */
  start: string
  /** ISO 8601; exclusive for all-day events. */
  end: string
  allDay: boolean
  status: EventStatus
  description?: string
  location?: string
  categoryIds: string[]
  /** Set when the event books a resource. */
  resourceId?: string
  /** Calendar that created a resource booking. */
  bookedByCalendarId?: string
  /** Details hidden by ACL; render as free/busy (FR-18). */
  isBlocked?: boolean
  /** CalDAV ETag for sync (design §5/§7). */
  etag?: string
  /** Last modification time from the source (ISO 8601). */
  lastModified?: string
  /** URL of the CalDAV resource (an .ics file) that holds the event; set for CalDAV events. */
  href?: string
  /**
   * Identifies one occurrence of a recurring event: the original start as a UTC instant
   * (`2026-10-26T08:00:00Z`), or a date (`2026-11-05`) for an all-day series. Absent for single events.
   */
  recurrenceId?: string
  /** Part of a recurring series (also for single occurrences that were changed). */
  recurring?: boolean
  /** The series' first RRULE as text (`FREQ=WEEKLY;BYDAY=MO;COUNT=6`); absent for a changed occurrence. */
  repeatRule?: string
  /**
   * The start of the series' next occurrence after this one, as `start` is written (display-zone
   * wall clock). Absent when there is none, for a changed occurrence, and when it is unknown.
   */
  nextStart?: string
  /** The names in the iCal `CATEGORIES`; `categoryIds` are resolved from them by the app. */
  categoryNames?: string[]
  /**
   * Who organizes the event: the one set in this app (`X-WEB-CALENDAR-ORGANIZER`), else the iCal
   * `ORGANIZER` (set for meetings, rarely for an event of one person).
   */
  organizer?: EventPerson
  /** The iCal `ATTENDEE`s, at most 200: what search finds people by (not shown yet). */
  attendees?: EventPerson[]
  /** Who made the event in this app (`X-WEB-CALENDAR-CREATOR`); absent if made elsewhere. */
  creator?: EventPerson
}

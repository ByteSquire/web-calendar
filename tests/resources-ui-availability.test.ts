import { describe, expect, it } from 'vitest'
import type { Calendar } from '../shared/types/calendar'
import type { AvailabilityResponse } from '../shared/types/resources-api'
import {
  apiIdOfResourceCalendar,
  availabilityRanges,
  availabilityToEvents,
  BUSY_PENDING_TITLE,
  calendarsForMissingTitles,
  isResourceCalendarId,
  toCalendarResources,
  toResourceCalendars,
} from '../app/utils/resources/availability'
import { slotOf, wallClockOf } from '../app/utils/resources/slot'
import type { ApiResource } from '../app/utils/resources/types'

const ZONE = 'Europe/Berlin'

const room: ApiResource = {
  id: 5,
  name: 'Room 1',
  type: 'room',
  location: 'Floor 2',
  capacity: 8,
  description: null,
  active: true,
  right: 'book',
}

describe('resources as sidebar entries', () => {
  it("takes the viewer's colour of a resource, and keeps the palette's as its own", () => {
    const [plain] = toResourceCalendars([room])
    const [chosen] = toResourceCalendars([room], [{ ref: 'res:5', color: '#B91C1C' }])
    expect(chosen!.color).toBe('#b91c1c')
    expect(chosen!.ownColor).toBe(plain!.color)
    expect(toResourceCalendars([room], [{ ref: 'res:6', color: '#b91c1c' }])[0]!.color).toBe(
      plain!.color,
    )
  })

  it("keeps the viewer's switch of a resource", () => {
    const shown = toResourceCalendars([room], [{ ref: 'res:5', color: null, visible: true }])
    expect(shown[0]!.defaultVisible).toBe(true)
    const off = toResourceCalendars([room], [{ ref: 'res:5', color: null, visible: false }])
    expect(off[0]!.defaultVisible).toBe(false)
  })

  it('builds a read-only resource calendar that starts hidden, and the resource that points at it', () => {
    const [calendar] = toResourceCalendars([room])
    expect(calendar).toMatchObject({
      id: 'res:5',
      name: 'Room 1',
      type: 'resource',
      resourceType: 'room',
      defaultVisible: false,
      readOnly: true,
    })
    expect(toCalendarResources([room, { ...room, id: 6, location: null, capacity: null }])).toEqual(
      [
        {
          id: '5',
          calendarId: 'res:5',
          name: 'Room 1',
          type: 'room',
          location: 'Floor 2',
          capacity: 8,
        },
        { id: '6', calendarId: 'res:6', name: 'Room 1', type: 'room' },
      ],
    )
  })

  it('recognises resource calendar ids', () => {
    expect(isResourceCalendarId('res:5')).toBe(true)
    expect(isResourceCalendarId('dav:/caldav/u/a/')).toBe(false)
    expect(apiIdOfResourceCalendar('res:5')).toBe(5)
    expect(apiIdOfResourceCalendar('res:x')).toBeNull()
    expect(apiIdOfResourceCalendar('dav:/res:5')).toBeNull()
  })
})

describe('availabilityRanges', () => {
  const at = (iso: string) => new Date(iso)

  it('keeps a short range in one piece', () => {
    expect(availabilityRanges(at('2026-10-19T00:00:00Z'), at('2026-11-09T00:00:00Z'))).toEqual([
      { from: '2026-10-19T00:00:00.000Z', to: '2026-11-09T00:00:00.000Z' },
    ])
  })

  it('cuts a long range into pieces of at most 62 days', () => {
    const pieces = availabilityRanges(at('2026-01-01T00:00:00Z'), at('2027-01-01T00:00:00Z'))
    expect(pieces).toHaveLength(6)
    for (const piece of pieces) {
      expect(Date.parse(piece.to) - Date.parse(piece.from)).toBeLessThanOrEqual(62 * 86_400_000)
    }
    expect(pieces[0]!.from).toBe('2026-01-01T00:00:00.000Z')
    expect(pieces.at(-1)!.to).toBe('2027-01-01T00:00:00.000Z')
    for (let i = 1; i < pieces.length; i++) expect(pieces[i]!.from).toBe(pieces[i - 1]!.to)
  })

  it('never sends more than the cap', () => {
    expect(
      availabilityRanges(at('2020-01-01T00:00:00Z'), at('2030-01-01T00:00:00Z'), 3),
    ).toHaveLength(3)
  })
})

describe('availabilityToEvents', () => {
  const response: AvailabilityResponse = {
    from: '2026-11-01T00:00:00.000Z',
    to: '2026-11-30T00:00:00.000Z',
    resources: [
      {
        resourceId: 5,
        entries: [
          {
            bookingId: 1,
            start: '2026-11-05T08:00:00.000Z',
            end: '2026-11-05T09:00:00.000Z',
            status: 'approved',
            blocked: true,
            mine: false,
          },
          {
            bookingId: 2,
            start: '2026-11-06T08:00:00.000Z',
            end: '2026-11-06T09:00:00.000Z',
            status: 'pending',
            blocked: true,
            mine: false,
          },
          {
            bookingId: 3,
            start: '2026-11-07T08:00:00.000Z',
            end: '2026-11-07T09:00:00.000Z',
            status: 'approved',
            blocked: false,
            requesterName: 'Bob',
            eventUid: 'known',
            mine: false,
          },
          {
            bookingId: 4,
            start: '2026-11-08T08:00:00.000Z',
            end: '2026-11-08T09:00:00.000Z',
            status: 'pending',
            blocked: false,
            requesterName: 'Carol',
            eventUid: 'unknown',
            mine: true,
          },
        ],
      },
    ],
  }
  const events = availabilityToEvents(response, {
    displayTimeZone: ZONE,
    eventOf: (uid) => (uid === 'known' ? { title: 'Design workshop' } : undefined),
  })

  it('shows an approved blocked entry as the hatched Busy entry, without details', () => {
    expect(events[0]).toMatchObject({
      id: 'avail:1',
      calendarId: 'res:5',
      title: 'Busy',
      isBlocked: true,
      status: 'confirmed',
      start: '2026-11-05T09:00:00',
      end: '2026-11-05T10:00:00',
    })
    expect(events[0]).not.toHaveProperty('description')
  })

  it('shows a pending blocked entry as tentative and still without details', () => {
    expect(events[1]).toMatchObject({ title: BUSY_PENDING_TITLE, status: 'tentative' })
    expect(events[1]!.isBlocked).toBeUndefined()
  })

  it('names the resource of a pending blocked entry when it is known, never who booked it', () => {
    const named = availabilityToEvents(response, {
      displayTimeZone: ZONE,
      eventOf: () => undefined,
      resourceName: (id) => (id === 5 ? 'Van' : undefined),
    })
    expect(named[1]).toMatchObject({ title: 'Busy (Van, pending)', status: 'tentative' })
    expect(named[1]).not.toHaveProperty('description')
  })

  it('shows the requester as the organizer and uses the title of an event the browser has', () => {
    expect(events[2]).toMatchObject({
      title: 'Design workshop',
      organizer: { name: 'Bob' },
      status: 'confirmed',
    })
    expect(events[2]).not.toHaveProperty('description')
    expect(events[3]).toMatchObject({
      title: 'Booked',
      organizer: { name: 'Carol' },
      status: 'tentative',
    })
  })

  it('names no organizer on a blocked entry', () => {
    expect(events[0]).not.toHaveProperty('organizer')
    expect(events[1]).not.toHaveProperty('organizer')
  })

  it("takes the event's description, trimmed", () => {
    const described = availabilityToEvents(response, {
      displayTimeZone: ZONE,
      eventOf: (uid) =>
        uid === 'known'
          ? { title: 'Design workshop', description: ' Bring the plans. \n' }
          : undefined,
    })
    expect(described[2]).toMatchObject({
      title: 'Design workshop',
      description: 'Bring the plans.',
    })
  })

  it('points every entry at its resource', () => {
    expect(new Set(events.map((event) => event.resourceId))).toEqual(new Set(['5']))
    expect(new Set(events.map((event) => event.id)).size).toBe(4)
  })
})

describe('slots', () => {
  it('converts display-zone wall clock to UTC instants', () => {
    expect(
      slotOf({ start: '2026-11-05T09:00', end: '2026-11-05T10:30', allDay: false }, ZONE),
    ).toEqual({ startAt: '2026-11-05T08:00:00.000Z', endAt: '2026-11-05T09:30:00.000Z' })
  })

  it('takes an all-day range from midnight to midnight (end exclusive)', () => {
    expect(slotOf({ start: '2026-07-01', end: '2026-07-02', allDay: true }, ZONE)).toEqual({
      startAt: '2026-06-30T22:00:00.000Z',
      endAt: '2026-07-01T22:00:00.000Z',
    })
  })

  it('goes back to wall clock', () => {
    expect(wallClockOf('2026-11-05T08:00:00.000Z', ZONE)).toBe('2026-11-05T09:00:00')
  })
})

describe('calendarsForMissingTitles', () => {
  const cal = (href: string, extra: Partial<Calendar> = {}): Calendar => ({
    id: `dav:${href}`,
    name: href,
    type: 'caldav',
    color: '#000000',
    defaultVisible: true,
    href,
    ...extra,
  })
  const own = cal('/caldav/me/work/')
  const share = cal('/caldav/me/shared-12/')
  const busyOnly = cal('/caldav/me/shared-13/', { freeBusyOnly: true })
  const answer = (
    entries: { uid?: string; blocked?: boolean; id?: number | null; path?: string }[],
  ): AvailabilityResponse => ({
    from: 'f',
    to: 't',
    resources: [
      {
        resourceId: 5,
        entries: entries.map((entry, index) => ({
          bookingId: index + 1,
          start: 's',
          end: 'e',
          status: 'approved',
          blocked: entry.blocked ?? false,
          mine: false,
          ...(entry.uid ? { eventUid: entry.uid } : {}),
          ...(entry.path ? { eventCalendar: { id: entry.id ?? null, path: entry.path } } : {}),
        })),
      },
    ],
  })
  const all = [own, share, busyOnly]

  it('finds an own calendar by its path and a share by its id', () => {
    const answers = [
      answer([
        { uid: 'a', path: '/me/work/' },
        { uid: 'b', id: 12, path: '/owner/team/' },
      ]),
    ]
    expect(calendarsForMissingTitles(answers, all, new Set(), new Set())).toEqual([own, share])
  })

  it('skips known titles, loaded calendars, blocked entries and busy-times-only shares', () => {
    const answers = [
      answer([
        { uid: 'a', path: '/me/work/' },
        { uid: 'b', id: 12, path: '/owner/team/' },
        { uid: 'c', id: 13, path: '/owner/busy/' },
        { blocked: true },
      ]),
    ]
    expect(calendarsForMissingTitles(answers, all, new Set([share.id]), new Set(['a']))).toEqual([])
  })
})

// Search for events (app/utils/event-search.ts): what a query matches, the grouping of a series,
// and the range of dates kept in the browser.
import { describe, expect, it } from 'vitest'
import { Temporal } from 'temporal-polyfill'
import type { CalendarEvent } from '../shared/types/calendar'
import {
  SEARCH_RANGE_KEY,
  SEARCH_RANGE_MAX_DAYS,
  SEARCH_WORDS_MAX,
  checkSearchRange,
  defaultSearchRange,
  foldText,
  groupSearchResults,
  matchesSearch,
  readSearchRange,
  searchWords,
  searchableText,
  writeSearchRange,
} from '../app/utils/event-search'

function event(overrides: Partial<CalendarEvent>): CalendarEvent {
  return {
    id: 'e',
    calendarId: 'cal',
    uid: 'u',
    title: '',
    start: '2026-12-10T09:00',
    end: '2026-12-10T10:00',
    allDay: false,
    status: 'confirmed',
    categoryIds: [],
    ...overrides,
  }
}

function memoryStore() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  }
}

const today = Temporal.PlainDate.from('2026-12-06')

describe('the query', () => {
  it('folds case, accents and ß, so a name typed without its special letters is found', () => {
    expect(foldText('Müller STRAßE Café')).toBe('muller strasse cafe')
    expect(searchWords('  Müller   café ')).toEqual(['muller', 'cafe'])
    expect(searchWords('   ')).toEqual([])
    expect(searchWords('a b c d e f g h i j k l')).toHaveLength(SEARCH_WORDS_MAX)
  })

  it('matches when every word is somewhere in the event, and never without a word', () => {
    const text = searchableText(event({ title: 'Sprint planning', location: 'Room 42' }))
    expect(matchesSearch(text, searchWords('sprint 42'))).toBe(true)
    expect(matchesSearch(text, searchWords('sprint 43'))).toBe(false)
    expect(matchesSearch(text, [])).toBe(false)
  })

  it.each([
    ['the title', { title: 'Board meeting' }, 'board'],
    ['the place', { location: 'Lakeside Lodge' }, 'lakeside'],
    ['the description', { description: 'Bring the slides' }, 'slides'],
    ['a category of the event', { categoryNames: ['Travel'] }, 'travel'],
    ['the organizer by name', { organizer: { name: 'Sam Lee' } }, 'sam'],
    ['the organizer by e-mail', { organizer: { email: 'sam@example.com' } }, 'example.com'],
    ['a guest', { attendees: [{ name: 'Anna Müller' }, { email: 'bo@x.org' }] }, 'muller'],
    ['the maker in this app', { creator: { name: 'Alex Doe' } }, 'alex'],
  ])('finds an event by %s', (_label, fields, query) => {
    const text = searchableText(event(fields as Partial<CalendarEvent>))
    expect(matchesSearch(text, searchWords(query))).toBe(true)
  })

  it('finds by the name of a category the event is given by id', () => {
    expect(matchesSearch(searchableText(event({}), ['Work']), ['work'])).toBe(true)
  })
})

describe('the results', () => {
  const now = '2026-12-06T12:00'
  const weekly = (start: string, extra: Partial<CalendarEvent> = {}) =>
    event({
      id: `standup-${start}`,
      uid: 'standup',
      recurring: true,
      start: `${start}T09:00`,
      end: `${start}T09:15`,
      ...extra,
    })

  it('lists a series once, at its next occurrence, and says how many matched', () => {
    const [only, ...rest] = groupSearchResults(
      [weekly('2026-11-30'), weekly('2026-12-14'), weekly('2026-12-07')],
      now,
    )
    expect(rest).toEqual([])
    expect(only).toMatchObject({ repeats: true, matches: 3, event: { start: '2026-12-07T09:00' } })
  })

  it('lists a series that is over at its last occurrence', () => {
    const [only] = groupSearchResults([weekly('2026-11-23'), weekly('2026-11-30')], now)
    expect(only!.event.start).toBe('2026-11-30T09:00')
  })

  it('keeps series of different calendars apart, and single events as they are', () => {
    const results = groupSearchResults(
      [
        weekly('2026-12-07'),
        weekly('2026-12-07', { id: 'other', calendarId: 'cal-2' }),
        event({ id: 'single', start: '2026-12-08T10:00', end: '2026-12-08T11:00' }),
      ],
      now,
    )
    expect(results.map((result) => result.event.id)).toEqual([
      'standup-2026-12-07',
      'other',
      'single',
    ])
  })

  it('puts the upcoming first, soonest first, then the past, latest first', () => {
    const results = groupSearchResults(
      [
        event({ id: 'old', start: '2026-10-01T09:00', end: '2026-10-01T10:00' }),
        event({ id: 'later', start: '2027-02-01T09:00', end: '2027-02-01T10:00' }),
        event({ id: 'recent', start: '2026-12-01T09:00', end: '2026-12-01T10:00' }),
        event({ id: 'running', start: '2026-12-06T11:00', end: '2026-12-06T13:00' }),
        event({ id: 'soon', allDay: true, start: '2026-12-07', end: '2026-12-08' }),
      ],
      now,
    )
    expect(results.map((result) => result.event.id)).toEqual([
      'running',
      'soon',
      'later',
      'recent',
      'old',
    ])
  })
})

describe('the range', () => {
  it('is one month back to one year ahead by default', () => {
    expect(defaultSearchRange(today)).toEqual({
      from: Temporal.PlainDate.from('2026-11-06'),
      to: Temporal.PlainDate.from('2027-12-06'),
    })
  })

  it('refuses a start after the end and a range longer than the longest', () => {
    const from = Temporal.PlainDate.from('2026-01-01')
    expect(checkSearchRange({ from, to: from })).toBeNull()
    expect(checkSearchRange({ from, to: from.subtract({ days: 1 }) })).toBe('order')
    expect(checkSearchRange({ from, to: from.add({ days: SEARCH_RANGE_MAX_DAYS - 1 }) })).toBeNull()
    expect(checkSearchRange({ from, to: from.add({ days: SEARCH_RANGE_MAX_DAYS }) })).toBe('length')
  })

  it('is kept as days around today, so it moves on with the days', () => {
    const store = memoryStore()
    writeSearchRange(store, today, {
      from: today.subtract({ days: 7 }),
      to: today.add({ days: 30 }),
    })
    expect(JSON.parse(store.getItem(SEARCH_RANGE_KEY)!)).toEqual({ back: 7, ahead: 30 })
    const tomorrow = today.add({ days: 1 })
    expect(readSearchRange(store, tomorrow)).toEqual({
      from: tomorrow.subtract({ days: 7 }),
      to: tomorrow.add({ days: 30 }),
    })
  })

  it('goes back to the default when forgotten, unreadable, wrong or without storage', () => {
    const store = memoryStore()
    writeSearchRange(store, today, null)
    expect(readSearchRange(store, today)).toEqual(defaultSearchRange(today))
    for (const stored of ['{', '{"back":-5,"ahead":-10}', '{"back":1.5,"ahead":3}', '[]']) {
      store.setItem(SEARCH_RANGE_KEY, stored)
      expect(readSearchRange(store, today)).toEqual(defaultSearchRange(today))
    }
    expect(readSearchRange(null, today)).toEqual(defaultSearchRange(today))
    const failing = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    }
    expect(readSearchRange(failing, today)).toEqual(defaultSearchRange(today))
    expect(() => writeSearchRange(failing, today, defaultSearchRange(today))).not.toThrow()
  })
})

// Dragging an event (FR-36): what a drop or a resize in FullCalendar means as the time range an
// edit writes (app/utils/writes/move.ts).
import { describe, expect, it } from 'vitest'
import { isSameRange, movedRange } from '../app/utils/writes/move'

const timed = { start: '2026-12-02T13:00', end: '2026-12-02T14:30', allDay: false }
const allDay = { start: '2026-12-02', end: '2026-12-04', allDay: true }

describe('the time a drop gives an event', () => {
  it('takes the start and end FullCalendar reports, as display-zone wall clock', () => {
    expect(
      movedRange(timed, {
        start: '2026-12-03T09:00:00Z',
        end: '2026-12-03T10:30:00Z',
        allDay: false,
      }),
    ).toEqual({ start: '2026-12-03T09:00', end: '2026-12-03T10:30', allDay: false })
    expect(movedRange(allDay, { start: '2026-12-07', end: '2026-12-09', allDay: true })).toEqual({
      start: '2026-12-07',
      end: '2026-12-09',
      allDay: true,
    })
  })

  it('keeps the length of an event without an end, as long as it keeps its kind', () => {
    expect(movedRange(timed, { start: '2026-12-05T08:00:00Z', end: '', allDay: false })).toEqual({
      start: '2026-12-05T08:00',
      end: '2026-12-05T09:30',
      allDay: false,
    })
    expect(movedRange(allDay, { start: '2026-12-10', end: '', allDay: true })).toEqual({
      start: '2026-12-10',
      end: '2026-12-12',
      allDay: true,
    })
  })

  it('gives the default length to an event that changes kind', () => {
    // from the all-day row into the hours: one hour
    expect(movedRange(allDay, { start: '2026-12-05T10:00:00Z', end: '', allDay: false })).toEqual({
      start: '2026-12-05T10:00',
      end: '2026-12-05T11:00',
      allDay: false,
    })
    // from the hours into the all-day row: one day, the end exclusive
    expect(movedRange(timed, { start: '2026-12-05', end: '', allDay: true })).toEqual({
      start: '2026-12-05',
      end: '2026-12-06',
      allDay: true,
    })
  })

  it('knows a drop back onto the same place', () => {
    expect(isSameRange(timed, { ...timed, start: '2026-12-02T13:00:00' })).toBe(true)
    expect(isSameRange(timed, { ...timed, end: '2026-12-02T15:00' })).toBe(false)
    expect(isSameRange(allDay, { ...allDay })).toBe(true)
    expect(
      isSameRange(allDay, { start: '2026-12-02T00:00', end: '2026-12-04T00:00', allDay: false }),
    ).toBe(false)
  })
})

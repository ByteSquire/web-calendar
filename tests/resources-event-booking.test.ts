// The booking an event's marks name, as the server has it (app/utils/resources/event-booking.ts):
// the marks are a copy written at booking time, so a decision or a cancellation since must show,
// free the resource for a new booking, and be written into the marks when the event is written.
import { describe, expect, it, vi } from 'vitest'
import {
  correctMarkStatus,
  isActiveBooking,
  marksHoldResource,
  shownStatus,
  statusInList,
} from '../app/utils/resources/event-booking'

const ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//test//EN',
  'BEGIN:VEVENT',
  'UID:e1',
  'DTSTAMP:20261209T080000Z',
  'DTSTART:20261210T100000Z',
  'DTEND:20261210T110000Z',
  'SUMMARY:Customer visit',
  'X-WEB-CALENDAR-RESOURCE:res:4',
  'X-WEB-CALENDAR-BOOKING:17',
  'X-WEB-CALENDAR-BOOKING-STATUS:pending',
  'END:VEVENT',
  'END:VCALENDAR',
  '',
].join('\r\n')

const marks = { resourceId: 4, bookingId: 17, status: 'pending' as const }

describe('the status of a marked booking', () => {
  it('is found by its id in the list the caller may see', () => {
    const list = [
      { id: 3, status: 'approved' as const },
      { id: 17, status: 'cancelled' as const },
    ]
    expect(statusInList(list, 17)).toBe('cancelled')
    expect(statusInList(list, 99)).toBeNull()
  })

  it("is the server's when known, else the marks'", () => {
    expect(shownStatus(marks, 'approved')).toBe('approved')
    expect(shownStatus(marks, null)).toBe('pending')
    expect(shownStatus(undefined, 'approved')).toBeUndefined()
  })

  it('is active while pending or approved', () => {
    expect(isActiveBooking('pending')).toBe(true)
    expect(isActiveBooking('approved')).toBe(true)
    expect(isActiveBooking('cancelled')).toBe(false)
    expect(isActiveBooking('declined')).toBe(false)
    expect(isActiveBooking(null)).toBe(false)
  })

  it('holds the resource unless the server or the marks say it ended', () => {
    expect(marksHoldResource(marks, null)).toBe(true)
    expect(marksHoldResource(marks, 'cancelled')).toBe(false)
    expect(marksHoldResource({ ...marks, status: 'declined' }, null)).toBe(false)
    // Marks without a status (an older copy) still hold it.
    expect(marksHoldResource({ resourceId: 4, bookingId: 17 }, null)).toBe(true)
    expect(marksHoldResource(undefined, null)).toBe(false)
  })
})

describe('correcting the marks', () => {
  function client() {
    return {
      getObject: vi.fn(async () => ({ data: ICS, etag: '"e1"' })),
      putObject: vi.fn(async () => undefined),
    }
  }

  it("writes the server's status, with the etag it read", async () => {
    const calendar = client()
    expect(await correctMarkStatus(calendar, '/e1.ics', marks, 'cancelled')).toBe(true)
    const written = calendar.putObject.mock.calls[0]![0] as { data: string; etag: string }
    expect(written.etag).toBe('"e1"')
    expect(written.data).toContain('X-WEB-CALENDAR-BOOKING-STATUS:cancelled')
    expect(written.data).not.toContain('X-WEB-CALENDAR-BOOKING-STATUS:pending')
    expect(written.data).toContain('X-WEB-CALENDAR-BOOKING:17')
    expect(written.data).toContain('SUMMARY:Customer visit')
  })

  it('reads and writes nothing when the marks already say it', async () => {
    const calendar = client()
    expect(await correctMarkStatus(calendar, '/e1.ics', marks, 'pending')).toBe(false)
    expect(calendar.getObject).not.toHaveBeenCalled()
    expect(calendar.putObject).not.toHaveBeenCalled()
  })

  it('writes nothing when the stored event already has the status', async () => {
    const calendar = client()
    const stale = { ...marks, status: 'approved' as const }
    expect(await correctMarkStatus(calendar, '/e1.ics', stale, 'pending')).toBe(false)
    expect(calendar.putObject).not.toHaveBeenCalled()
  })
})

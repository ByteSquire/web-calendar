// The warning of an event dialog that a chosen resource is already taken (FR-17/18/19), and the
// demo's counterpart of switching approval off.
import { describe, expect, it } from 'vitest'
import type { AvailabilityEntry } from '../shared/types/resources-api'
import { conflictLines, takersFromEntries } from '~/utils/resources/conflicts'
import {
  acceptLocal,
  approveFreeLocal,
  isFreeLocal,
  withOverlaps,
  type BookingRow,
} from '~/utils/resources/rows'

const ZONE = 'UTC'
const slot = { startAt: '2026-11-05T10:00:00.000Z', endAt: '2026-11-05T11:00:00.000Z' }

function entry(change: Partial<AvailabilityEntry>): AvailabilityEntry {
  return {
    bookingId: 1,
    start: '2026-11-05T09:00:00.000Z',
    end: '2026-11-05T10:30:00.000Z',
    status: 'approved',
    blocked: false,
    requesterName: 'Robin Park',
    eventUid: 'uid-1',
    mine: false,
    ...change,
  }
}

describe('takersFromEntries', () => {
  const titleOf = (uid: string) => (uid === 'uid-1' ? 'Design review' : undefined)

  it('names who and what only when the answer gives them', () => {
    const takers = takersFromEntries(
      [
        entry({}),
        entry({ bookingId: 2, blocked: true, requesterName: undefined, eventUid: undefined }),
      ],
      slot,
      { titleOf },
    )
    expect(takers).toEqual([
      expect.objectContaining({ pending: false, who: 'Robin Park', what: 'Design review' }),
      { start: '2026-11-05T09:00:00.000Z', end: '2026-11-05T10:30:00.000Z', pending: false },
    ])
  })

  it('never names a blocked booking, even with a title for its uid', () => {
    const [taker] = takersFromEntries([entry({ blocked: true })], slot, { titleOf })
    expect(taker).not.toHaveProperty('who')
    expect(taker).not.toHaveProperty('what')
  })

  it('counts partial overlaps, not bookings that only touch the slot, nor the event itself', () => {
    const touching = entry({
      bookingId: 3,
      start: '2026-11-05T11:00:00.000Z',
      end: '2026-11-05T12:00:00.000Z',
    })
    const partial = entry({
      bookingId: 4,
      start: '2026-11-05T10:59:00.000Z',
      end: '2026-11-05T12:00:00.000Z',
    })
    const own = entry({ bookingId: 5, eventUid: 'uid-own' })
    const takers = takersFromEntries([touching, partial, own], slot, { ownUid: 'uid-own' })
    expect(takers.map((taker) => taker.start)).toEqual(['2026-11-05T10:59:00.000Z'])
  })
})

describe('conflictLines', () => {
  it('is empty when the time is free', () => {
    expect(conflictLines([], ZONE)).toEqual([])
    expect(conflictLines([{ resourceName: 'Room 1', takers: [] }], ZONE)).toEqual([])
  })

  it('says who booked what, and that booking anyway waits for a manager', () => {
    const lines = conflictLines(
      [
        {
          resourceName: 'Room 1',
          takers: [
            {
              start: '2026-11-05T09:00:00.000Z',
              end: '2026-11-05T10:30:00.000Z',
              pending: false,
              who: 'Robin Park',
              what: 'Design review',
            },
          ],
        },
      ],
      ZONE,
    )
    expect(lines[0]).toMatch(
      /^Room 1 is booked by Robin Park for “Design review”, .*09:00–10:30\.$/,
    )
    expect(lines[1]).toBe('If you book anyway, your booking waits until a manager decides.')
    expect(lines).toHaveLength(2)
  })

  it('keeps a hidden booking anonymous', () => {
    const lines = conflictLines(
      [
        {
          resourceName: 'Van',
          takers: [
            { start: '2026-11-05T09:00:00.000Z', end: '2026-11-05T12:00:00.000Z', pending: true },
          ],
        },
      ],
      ZONE,
    )
    expect(lines[0]).toMatch(/^Van is already requested, .*, waiting for approval\.$/)
    expect(lines[1]).toBe('If you book anyway, your booking waits until a manager decides.')
  })
})

describe('approving the free waiting rows (demo)', () => {
  const row = (id: number, start: string, end: string, change: Partial<BookingRow> = {}) =>
    ({
      id,
      resourceId: 'res-room-a',
      resourceName: 'Room A',
      requesterName: 'Someone',
      start: `2026-11-05T${start}:00.000Z`,
      end: `2026-11-05T${end}:00.000Z`,
      status: 'pending',
      mine: false,
      createdAt: '2026-11-01T08:00:00.000Z',
      orphaned: false,
      overlapIds: [],
      clashes: [],
      ...change,
    }) satisfies BookingRow
  const now = new Date('2026-11-05T08:00:00.000Z')

  it('approves only rows that overlap nothing, and keeps ended, orphaned and other rows', () => {
    const rows = [
      row(1, '09:00', '10:00'),
      row(2, '11:00', '12:30'),
      row(3, '12:00', '13:00'),
      row(4, '14:00', '15:00', { orphaned: true }),
      row(5, '06:00', '07:00'),
      row(6, '16:00', '17:00', { resourceId: 'res-van' }),
    ]
    const result = approveFreeLocal(rows, 'res-room-a', now)
    expect(result.approved).toEqual([1])
    expect(result.rows.map((item) => [item.id, item.status])).toEqual([
      [1, 'approved'],
      [2, 'pending'],
      [3, 'pending'],
      [4, 'pending'],
      [5, 'pending'],
      [6, 'pending'],
    ])
  })

  it('treats an approved or waiting row of the same resource as taking the time', () => {
    const approved = row(1, '09:00', '10:00', { status: 'approved' })
    const declined = row(2, '09:00', '10:00', { status: 'declined' })
    expect(isFreeLocal([approved], row(9, '09:30', '10:30'))).toBe(false)
    expect(isFreeLocal([declined], row(9, '09:30', '10:30'))).toBe(true)
    expect(isFreeLocal([approved], row(9, '10:00', '11:00'))).toBe(true)
  })
})

describe('accepting a request over an approved booking (demo)', () => {
  const row = (id: number, status: BookingRow['status'], start: string, end: string) =>
    ({
      id,
      resourceId: 'res-room-a',
      resourceName: 'Room A',
      requesterName: `Person ${id}`,
      start: `2026-11-05T${start}:00.000Z`,
      end: `2026-11-05T${end}:00.000Z`,
      status,
      mine: false,
      createdAt: '2026-11-01T08:00:00.000Z',
      orphaned: false,
      overlapIds: [],
      clashes: [],
    }) satisfies BookingRow

  it('shows the approved booking as a clash and cancels it on accept', () => {
    const rows = withOverlaps([
      row(1, 'approved', '09:00', '11:00'),
      row(2, 'pending', '10:00', '12:00'),
    ])
    expect(rows[1]!.clashes).toEqual([
      expect.objectContaining({ id: 1, requesterName: 'Person 1' }),
    ])
    const result = acceptLocal(rows, 2)
    expect(result.cancelled.map((item) => item.id)).toEqual([1])
    expect(result.rows.map((item) => [item.id, item.status])).toEqual([
      [1, 'cancelled'],
      [2, 'approved'],
    ])
  })
})

// The rows of the page "Resource bookings": pending requests for managers and the viewer's own
// bookings, in one shape for the live data (API answers) and the demo data (local state). Pure.
import { Temporal } from 'temporal-polyfill'
import type { BookingRequest } from '../../../shared/types/resources-api'
import type { ApiBooking, ApiManagedBooking, BookingStatus } from './types'

export interface BookingRow {
  id: number
  /** The id of the resource as the calendar state has it. */
  resourceId: string
  resourceName: string
  requesterName: string
  /** UTC ISO instants. */
  start: string
  end: string
  status: BookingStatus
  mine: boolean
  createdAt: string
  /** The booker's event cannot be found (resources part 3). */
  orphaned: boolean
  /** Other pending bookings of the same resource that overlap this one. */
  overlapIds: number[]
  /** Approved bookings of the same resource that overlap this one: approving it cancels them. */
  clashes: BookingClash[]
}

export interface BookingClash {
  id: number
  requesterName: string
  start: string
  end: string
}

export function fromRequest(request: BookingRequest): BookingRow {
  return {
    id: request.bookingId,
    resourceId: String(request.resourceId),
    resourceName: request.resourceName,
    requesterName: request.requesterName,
    start: request.start,
    end: request.end,
    status: 'pending',
    mine: false,
    createdAt: request.createdAt,
    orphaned: request.orphanedAt !== null,
    overlapIds: request.overlappingPendingIds,
    clashes: request.overlappingApproved.map((other) => ({
      id: other.bookingId,
      requesterName: other.requesterName,
      start: other.start,
      end: other.end,
    })),
  }
}

function isManaged(booking: ApiBooking): booking is ApiManagedBooking {
  return 'requester' in booking
}

/** A booking from `GET /api/resources/:id/bookings`; null when it is somebody else's. */
export function fromListedBooking(
  booking: ApiBooking,
  resource: { id: string; name: string },
  myUserId: number,
): BookingRow | null {
  if (isManaged(booking) && booking.requester.id !== myUserId) return null
  return {
    id: booking.id,
    resourceId: resource.id,
    resourceName: resource.name,
    requesterName: 'You',
    start: booking.startAt,
    end: booking.endAt,
    status: booking.status,
    mine: true,
    createdAt: '',
    orphaned: isManaged(booking) && booking.orphaned,
    overlapIds: [],
    clashes: [],
  }
}

/** Own bookings that still matter: waiting or approved, and not over. */
export function ownBookings(rows: readonly BookingRow[], now: Date): BookingRow[] {
  return rows
    .filter(
      (row) =>
        row.mine &&
        (row.status === 'pending' || row.status === 'approved') &&
        Date.parse(row.end) > now.getTime(),
    )
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || a.id - b.id)
}

export function pendingRequests(rows: readonly BookingRow[]): BookingRow[] {
  return rows
    .filter((row) => row.status === 'pending' && !row.mine)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id - b.id)
}

function overlaps(a: BookingRow, b: BookingRow): boolean {
  return (
    a.resourceId === b.resourceId &&
    Date.parse(a.start) < Date.parse(b.end) &&
    Date.parse(b.start) < Date.parse(a.end)
  )
}

/** Recomputes the overlap hints of the pending rows (demo data; the API sends its own). */
export function withOverlaps(rows: readonly BookingRow[]): BookingRow[] {
  const others = (row: BookingRow, status: BookingStatus) =>
    row.status === 'pending'
      ? rows.filter((o) => o.id !== row.id && o.status === status && overlaps(row, o))
      : []
  return rows.map((row) => ({
    ...row,
    overlapIds: others(row, 'pending').map((o) => o.id),
    clashes: others(row, 'approved').map((o) => ({
      id: o.id,
      requesterName: o.requesterName,
      start: o.start,
      end: o.end,
    })),
  }))
}

/**
 * Local counterpart of accept: approves, declines the overlapping pending ones and cancels the
 * overlapping approved ones (accept with `replace`).
 */
export function acceptLocal(
  rows: readonly BookingRow[],
  id: number,
): { rows: BookingRow[]; declined: BookingRow[]; cancelled: BookingRow[] } {
  const target = rows.find((row) => row.id === id && row.status === 'pending')
  if (!target) return { rows: [...rows], declined: [], cancelled: [] }
  const hit = (status: BookingStatus) =>
    rows.filter((row) => row.status === status && row.id !== id && overlaps(row, target))
  const declined = hit('pending')
  const cancelled = hit('approved')
  const declinedIds = new Set(declined.map((row) => row.id))
  const cancelledIds = new Set(cancelled.map((row) => row.id))
  const next = rows.map((row): BookingRow => {
    if (row.id === id) return { ...row, status: 'approved' }
    if (declinedIds.has(row.id)) return { ...row, status: 'declined' }
    return cancelledIds.has(row.id) ? { ...row, status: 'cancelled' } : row
  })
  return {
    rows: withOverlaps(next),
    declined: declined.map((row) => ({ ...row, status: 'declined' })),
    cancelled: cancelled.map((row) => ({ ...row, status: 'cancelled' })),
  }
}

export function setStatusLocal(
  rows: readonly BookingRow[],
  id: number,
  status: 'declined' | 'cancelled',
): BookingRow[] {
  return withOverlaps(rows.map((row) => (row.id === id ? { ...row, status } : row)))
}

/**
 * Local counterpart of switching approval off (the server's `approveWaitingBookings`): approves
 * the waiting rows of the resource, oldest slot first, that overlap no approved and no other
 * waiting row. Rows that overlap each other, ended ones and orphaned ones keep waiting.
 */
export function approveFreeLocal(
  rows: readonly BookingRow[],
  resourceId: string,
  now: Date,
): { rows: BookingRow[]; approved: number[] } {
  let next = [...rows]
  const approved: number[] = []
  const waiting = rows
    .filter((row) => row.resourceId === resourceId && row.status === 'pending')
    .filter((row) => !row.orphaned && Date.parse(row.end) > now.getTime())
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || a.id - b.id)
  for (const row of waiting) {
    if (!isFreeLocal(next, row)) continue
    next = next.map((item) => (item.id === row.id ? { ...item, status: 'approved' } : item))
    approved.push(row.id)
  }
  return { rows: withOverlaps(next), approved }
}

/** No approved and no other waiting row of the same resource overlaps `row`. */
export function isFreeLocal(rows: readonly BookingRow[], row: BookingRow): boolean {
  return !rows.some(
    (other) =>
      other.id !== row.id &&
      (other.status === 'pending' || other.status === 'approved') &&
      overlaps(row, other),
  )
}

/** Rows for the demo page: two overlapping requests for Room A, one of the viewer's for the Van. */
export function seedDemoRows(today: Temporal.PlainDate, zone: string): BookingRow[] {
  const at = (days: number, time: string) =>
    new Date(
      today.add({ days }).toPlainDateTime(Temporal.PlainTime.from(time)).toZonedDateTime(zone)
        .epochMilliseconds,
    ).toISOString()
  const created = (days: number) => at(days, '08:00')
  return withOverlaps([
    {
      id: 9001,
      resourceId: 'res-room-a',
      resourceName: 'Room A',
      requesterName: 'Priya Nair',
      start: at(1, '14:00'),
      end: at(1, '15:00'),
      status: 'pending',
      mine: false,
      createdAt: created(-2),
      orphaned: false,
      overlapIds: [],
      clashes: [],
    },
    {
      id: 9002,
      resourceId: 'res-room-a',
      resourceName: 'Room A',
      requesterName: 'Tom Becker',
      start: at(1, '14:30'),
      end: at(1, '16:00'),
      status: 'pending',
      mine: false,
      createdAt: created(-1),
      orphaned: false,
      overlapIds: [],
      clashes: [],
    },
    {
      id: 9003,
      resourceId: 'res-van',
      resourceName: 'Van',
      requesterName: 'You',
      start: at(3, '09:00'),
      end: at(3, '17:00'),
      status: 'pending',
      mine: true,
      createdAt: created(-1),
      orphaned: false,
      overlapIds: [],
      clashes: [],
    },
  ])
}

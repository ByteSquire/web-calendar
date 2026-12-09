import { randomBytes } from 'node:crypto'
import type { Database } from 'better-sqlite3'
import { LIMITS } from '../limits.mjs'
import { configuredLimit } from '../utils/configured-limits'
import { getResource } from './resources'
import type { BookingRow, BookingStatus } from './types'

// Bookings of resources (design §5, security review §7.4). The database is the source of truth;
// the overlap rule is also enforced by triggers (migration 006), so a race cannot get past it.

export interface BookingLimits {
  maxDurationMs: number
  /** Pending and approved bookings one user may have starting on the same UTC day,. */
  maxPerRequesterPerDay: number
  maxLookaheadMs: number
  /**
   * Pending and approved bookings one user may have in total, any day (security review
   * 2026-11-01, finding 6): the per-day limit alone does not bound a year of look-ahead, so a
   * requester could hold thousands of live bookings a day at a time.
   */
  maxLivePerRequester: number
}

const HOUR_MS = 60 * 60 * 1000

/** The defaults of the table in server/limits.mjs. */
export const DEFAULT_BOOKING_LIMITS: BookingLimits = {
  maxDurationMs: LIMITS.bookingMaxHours.default * HOUR_MS,
  maxPerRequesterPerDay: LIMITS.bookingsPerDay.default,
  maxLookaheadMs: LIMITS.bookingLookaheadDays.default * 24 * HOUR_MS,
  maxLivePerRequester: LIMITS.openBookingsPerUser.default,
}

/** The limits in force: the NUXT_LIMITS_BOOKING* variables, or the defaults. */
export function configuredBookingLimits(): BookingLimits {
  return {
    maxDurationMs: configuredLimit('bookingMaxHours') * HOUR_MS,
    maxPerRequesterPerDay: configuredLimit('bookingsPerDay'),
    maxLookaheadMs: configuredLimit('bookingLookaheadDays') * 24 * HOUR_MS,
    maxLivePerRequester: configuredLimit('openBookingsPerUser'),
  }
}

export type BookingErrorCode =
  | 'invalid_slot'
  | 'resource_unavailable'
  | 'in_past'
  | 'too_long'
  | 'too_far_ahead'
  | 'daily_limit'
  | 'live_limit'
  | 'overlap'
  | 'not_found'
  | 'invalid_transition'

export type BookingResult<T> = ({ ok: true } & T) | { ok: false; code: BookingErrorCode }

export interface NewBooking {
  resourceId: number
  requesterId: number
  /** Any ISO 8601 instant; stored as UTC with milliseconds. */
  startAt: string
  endAt: string
  /** The collection holding the event, as the requester sees it: '/<sub>/<name>/'. */
  eventCalendarPath: string
  eventUid: string
}

export interface BookingRange {
  /** Bookings that overlap [from, to): they start before `to` and end after `from`. */
  from?: string
  to?: string
}

function fail(code: BookingErrorCode): { ok: false; code: BookingErrorCode } {
  return { ok: false, code }
}

function toUtc(value: string): string | null {
  const time = Date.parse(value)
  return Number.isNaN(time) ? null : new Date(time).toISOString()
}

export function newBlockRef(): string {
  return randomBytes(16).toString('hex')
}

export function getBooking(db: Database, id: number): BookingRow | null {
  return (
    db.prepare<[number], BookingRow>('SELECT * FROM calendar_bookings WHERE id = ?').get(id) ?? null
  )
}

/** The limits in force; a limit given as undefined keeps its default (a missing setting must not lift it). */
function limitsOf(given: Partial<BookingLimits> | undefined): BookingLimits {
  const set = Object.entries(given ?? {}).filter(([, value]) => value !== undefined)
  return { ...configuredBookingLimits(), ...Object.fromEntries(set) }
}

/**
 * The checks of a slot for a requester: the resource is active, the slot is not in the past, not
 * too long or too far ahead, and the requester's day is not full. `exceptId`: a booking being
 * moved does not count against its own day. Inside the caller's transaction.
 */
function checkSlot(
  db: Database,
  slot: { resourceId: number; requesterId: number; startAt: string; endAt: string },
  now: Date,
  limits: BookingLimits,
  exceptId = 0,
): { ok: false; code: BookingErrorCode } | null {
  const { startAt, endAt } = slot
  const resource = getResource(db, slot.resourceId)
  if (!resource || resource.active !== 1) return fail('resource_unavailable')
  if (startAt < now.toISOString()) return fail('in_past')
  if (Date.parse(endAt) - Date.parse(startAt) > limits.maxDurationMs) return fail('too_long')
  if (Date.parse(startAt) - now.getTime() > limits.maxLookaheadMs) return fail('too_far_ahead')
  const { count } = db
    .prepare<[number, string, number], { count: number }>(
      `SELECT COUNT(*) AS count FROM calendar_bookings
       WHERE requester_id = ? AND status IN ('pending', 'approved') AND substr(start_at, 1, 10) = ?
         AND id <> ?`,
    )
    .get(slot.requesterId, startAt.slice(0, 10), exceptId)!
  if (count >= limits.maxPerRequesterPerDay) return fail('daily_limit')
  return null
}

/**
 * Creates a pending booking after checking the slot and the limits, in one transaction. A pending
 * booking may overlap other bookings, approved ones too: a manager decides (design §5), and only
 * approving checks the overlap.
 */
export function createBooking(
  db: Database,
  input: NewBooking,
  options: { now?: Date; limits?: Partial<BookingLimits> } = {},
): BookingResult<{ booking: BookingRow }> {
  const now = options.now ?? new Date()
  const limits = limitsOf(options.limits)
  const startAt = toUtc(input.startAt)
  const endAt = toUtc(input.endAt)
  if (!startAt || !endAt || endAt <= startAt || input.eventUid === '') return fail('invalid_slot')

  const create = db.transaction((): BookingResult<{ booking: BookingRow }> => {
    const refused = checkSlot(db, { ...input, startAt, endAt }, now, limits)
    if (refused) return refused
    const { liveCount } = db
      .prepare<[number], { liveCount: number }>(
        `SELECT COUNT(*) AS liveCount FROM calendar_bookings
         WHERE requester_id = ? AND status IN ('pending', 'approved')`,
      )
      .get(input.requesterId)!
    if (liveCount >= limits.maxLivePerRequester) return fail('live_limit')
    const booking = db
      .prepare<[number, number, string, string, string, string, string], BookingRow>(
        `INSERT INTO calendar_bookings
           (resource_id, requester_id, start_at, end_at, event_calendar_path, event_uid, block_ref)
         VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      )
      .get(
        input.resourceId,
        input.requesterId,
        startAt,
        endAt,
        input.eventCalendarPath,
        input.eventUid,
        newBlockRef(),
      )!
    return { ok: true, booking }
  })
  return create.immediate()
}

/**
 * Moves a pending or approved booking to a new slot, as its event moved (design §5). The slot is
 * checked as a new booking's is (the live limit aside: it is the same booking), and the booking is
 * pending again: a manager decides on the new time, or `approveFreeBooking` takes a free one for a
 * resource without approval. `moved` is false when the slot did not change; nothing is written then.
 */
export function moveBookingSlot(
  db: Database,
  id: number,
  slot: { startAt: string; endAt: string },
  options: { now?: Date; limits?: Partial<BookingLimits> } = {},
): BookingResult<{ booking: BookingRow; moved: boolean; previous: BookingRow }> {
  const now = options.now ?? new Date()
  const limits = limitsOf(options.limits)
  const startAt = toUtc(slot.startAt)
  const endAt = toUtc(slot.endAt)
  if (!startAt || !endAt || endAt <= startAt) return fail('invalid_slot')
  const move = db.transaction(
    (): BookingResult<{ booking: BookingRow; moved: boolean; previous: BookingRow }> => {
      const current = getBooking(db, id)
      if (!current) return fail('not_found')
      if (current.status !== 'pending' && current.status !== 'approved') {
        return fail('invalid_transition')
      }
      if (current.start_at === startAt && current.end_at === endAt) {
        return { ok: true, booking: current, moved: false, previous: current }
      }
      const refused = checkSlot(
        db,
        { resourceId: current.resource_id, requesterId: current.requester_id, startAt, endAt },
        now,
        limits,
        id,
      )
      if (refused) return refused
      const booking = db
        .prepare<[string, string, number], BookingRow>(
          `UPDATE calendar_bookings
           SET start_at = ?, end_at = ?, status = 'pending', decided_at = NULL, approver_id = NULL,
               orphaned_at = NULL, reconcile_attempts = 0
           WHERE id = ? RETURNING *`,
        )
        .get(startAt, endAt, id)!
      return { ok: true, booking, moved: true, previous: current }
    },
  )
  return move.immediate()
}

function listWhere(
  db: Database,
  column: 'resource_id' | 'requester_id',
  id: number,
  range: BookingRange,
  statuses?: readonly BookingStatus[],
): BookingRow[] {
  const clauses = [`${column} = ?`]
  const params: (string | number)[] = [id]
  if (range.to !== undefined) {
    clauses.push('start_at < ?')
    params.push(range.to)
  }
  if (range.from !== undefined) {
    clauses.push('end_at > ?')
    params.push(range.from)
  }
  if (statuses) {
    clauses.push(`status IN (${statuses.map(() => '?').join(', ')})`)
    params.push(...statuses)
  }
  return db
    .prepare<(string | number)[], BookingRow>(
      `SELECT * FROM calendar_bookings WHERE ${clauses.join(' AND ')} ORDER BY start_at, id`,
    )
    .all(...params)
}

export function listBookingsByResource(
  db: Database,
  resourceId: number,
  range: BookingRange = {},
  statuses?: readonly BookingStatus[],
): BookingRow[] {
  return listWhere(db, 'resource_id', resourceId, range, statuses)
}

export function listBookingsByRequester(
  db: Database,
  requesterId: number,
  range: BookingRange = {},
  statuses?: readonly BookingStatus[],
): BookingRow[] {
  return listWhere(db, 'requester_id', requesterId, range, statuses)
}

/** Bookings of every resource in a range, optionally of some statuses. */
export function listBookingsInRange(
  db: Database,
  range: BookingRange,
  statuses?: readonly BookingStatus[],
): BookingRow[] {
  const clauses = ['1 = 1']
  const params: string[] = []
  if (range.to !== undefined) {
    clauses.push('start_at < ?')
    params.push(range.to)
  }
  if (range.from !== undefined) {
    clauses.push('end_at > ?')
    params.push(range.from)
  }
  if (statuses) {
    clauses.push(`status IN (${statuses.map(() => '?').join(', ')})`)
    params.push(...statuses)
  }
  return db
    .prepare<string[], BookingRow>(
      `SELECT * FROM calendar_bookings WHERE ${clauses.join(' AND ')} ORDER BY start_at, id`,
    )
    .all(...params)
}

/** The approved bookings of the resource that overlap `[startAt, endAt)`, but `exceptId`. */
export function listApprovedOverlaps(
  db: Database,
  resourceId: number,
  startAt: string,
  endAt: string,
  exceptId: number,
): BookingRow[] {
  return db
    .prepare<[number, string, string, number], BookingRow>(
      `SELECT * FROM calendar_bookings
       WHERE resource_id = ? AND status = 'approved' AND start_at < ? AND end_at > ? AND id <> ?
       ORDER BY start_at, id`,
    )
    .all(resourceId, endAt, startAt, exceptId)
}

/**
 * Approves a pending booking and declines the pending ones that overlap it, in one transaction.
 * When an approved booking holds the slot it fails with `overlap`, unless `replaceApproved`: the
 * approved ones that overlap are then cancelled first (`cancelledIds`).
 */
export function approveBooking(
  db: Database,
  id: number,
  approverId: number,
  now: Date = new Date(),
  options: { replaceApproved?: boolean } = {},
): BookingResult<{ booking: BookingRow; declinedIds: number[]; cancelledIds: number[] }> {
  const approve = db.transaction(
    (): BookingResult<{ booking: BookingRow; declinedIds: number[]; cancelledIds: number[] }> => {
      const current = getBooking(db, id)
      if (!current) return fail('not_found')
      if (current.status !== 'pending') return fail('invalid_transition')
      const held = listApprovedOverlaps(
        db,
        current.resource_id,
        current.start_at,
        current.end_at,
        id,
      )
      if (held.length > 0 && !options.replaceApproved) return fail('overlap')
      const stamp = now.toISOString()
      const cancel = db.prepare<[string, number]>(
        `UPDATE calendar_bookings SET status = 'cancelled', decided_at = ? WHERE id = ?`,
      )
      for (const other of held) cancel.run(stamp, other.id)
      const booking = db
        .prepare<[string, number, number], BookingRow>(
          `UPDATE calendar_bookings SET status = 'approved', decided_at = ?, approver_id = ?
           WHERE id = ? RETURNING *`,
        )
        .get(stamp, approverId, id)!
      const declinedIds = db
        .prepare<[string, number, number, number, string, string], { id: number }>(
          `UPDATE calendar_bookings SET status = 'declined', decided_at = ?, approver_id = ?
           WHERE resource_id = ? AND id <> ? AND status = 'pending'
             AND start_at < ? AND end_at > ?
           RETURNING id`,
        )
        .all(stamp, approverId, booking.resource_id, id, booking.end_at, booking.start_at)
        .map((row) => row.id)
        .sort((a, b) => a - b)
      return { ok: true, booking, declinedIds, cancelledIds: held.map((other) => other.id) }
    },
  )
  return approve.immediate()
}

/**
 * Approves a pending booking without a manager's decision (a resource that needs no approval),
 * but only while no approved and no other pending booking of the resource overlaps it: such a
 * booking waits for a manager. Null when it was not approved. `approverId` is the person who
 * switched approval off, or null when the booking was approved as it was made.
 */
export function approveFreeBooking(
  db: Database,
  id: number,
  approverId: number | null,
  now: Date = new Date(),
): BookingRow | null {
  return (
    db
      .prepare<[string, number | null, number], BookingRow>(
        `UPDATE calendar_bookings AS b SET status = 'approved', decided_at = ?, approver_id = ?
         WHERE b.id = ? AND b.status = 'pending'
           AND NOT EXISTS (
             SELECT 1 FROM calendar_bookings o
             WHERE o.resource_id = b.resource_id AND o.id <> b.id
               AND o.status IN ('pending', 'approved')
               AND o.start_at < b.end_at AND o.end_at > b.start_at
           )
         RETURNING *`,
      )
      .get(now.toISOString(), approverId, id) ?? null
  )
}

/**
 * Declines (pending only) or cancels (pending or approved) a booking. Approving goes through
 * approveBooking. `actorId` is stored as the approver when a manager declines.
 */
export function transitionBooking(
  db: Database,
  id: number,
  to: 'declined' | 'cancelled',
  actorId: number | null,
  now: Date = new Date(),
): BookingResult<{ booking: BookingRow }> {
  const move = db.transaction((): BookingResult<{ booking: BookingRow }> => {
    const current = getBooking(db, id)
    if (!current) return fail('not_found')
    const allowed: readonly BookingStatus[] =
      to === 'declined' ? ['pending'] : ['pending', 'approved']
    if (!allowed.includes(current.status)) return fail('invalid_transition')
    const booking = db
      .prepare<[string, string, number | null, number], BookingRow>(
        `UPDATE calendar_bookings
         SET status = ?, decided_at = ?, approver_id = COALESCE(?, approver_id)
         WHERE id = ? RETURNING *`,
      )
      .get(to, now.toISOString(), to === 'declined' ? actorId : null, id)!
    return { ok: true, booking }
  })
  return move.immediate()
}

/** Records one more failed look for the booking event; `orphaned_at` keeps its first time. */
export function markBookingOrphaned(
  db: Database,
  id: number,
  now: Date = new Date(),
): BookingRow | null {
  return (
    db
      .prepare<[string, number], BookingRow>(
        `UPDATE calendar_bookings
         SET orphaned_at = COALESCE(orphaned_at, ?), reconcile_attempts = reconcile_attempts + 1
         WHERE id = ? RETURNING *`,
      )
      .get(now.toISOString(), id) ?? null
  )
}

/** The booking event was found again. */
export function clearBookingOrphaned(db: Database, id: number): BookingRow | null {
  return (
    db
      .prepare<[number], BookingRow>(
        `UPDATE calendar_bookings SET orphaned_at = NULL, reconcile_attempts = 0
         WHERE id = ? RETURNING *`,
      )
      .get(id) ?? null
  )
}

/** Points the booking at its event after the event moved to another calendar. */
export function setBookingEvent(
  db: Database,
  id: number,
  eventCalendarPath: string,
  eventUid: string,
): BookingRow | null {
  return (
    db
      .prepare<[string, string, number], BookingRow>(
        'UPDATE calendar_bookings SET event_calendar_path = ?, event_uid = ? WHERE id = ? RETURNING *',
      )
      .get(eventCalendarPath, eventUid, id) ?? null
  )
}

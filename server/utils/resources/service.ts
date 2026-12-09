// Bookings of resources (FR-16/17/19): the rules in one place, over the frozen DB modules. Every
// state change is one transaction with its audit entry; the availability block is written after
// the commit, so a store that is down never loses a booking - `syncBlock` can run again, and
// `repairBlocks` does that for every booking that may still matter.
import type { Database } from 'better-sqlite3'
import { recordAudit } from '../../db/audit-log'
import {
  approveBooking,
  approveFreeBooking,
  createBooking,
  getBooking,
  listApprovedOverlaps,
  listBookingsByRequester,
  listBookingsByResource,
  moveBookingSlot,
  transitionBooking,
  type BookingErrorCode,
  type BookingLimits,
} from '../../db/bookings'
import { getResource, listResources, updateResource } from '../../db/resources'
import { effectiveResourceRight } from '../../db/resource-acl'
import type { BookingRow, ResourceRight, ResourceRow } from '../../db/types'
import { blockPath, buildAvailabilityBlock, type BlockStore } from './block'
import { createBlockLabels } from './block-label'
import { eventCalendarReader } from './event-calendar'

export interface Actor {
  id: number
  /** The Kanidm `sub`; recorded as the actor of every audit entry. */
  sub: string
  /** Group names as resource rules name them (`actorOf` in caller.ts). */
  groups: readonly string[]
}

export interface ServiceDeps {
  db: Database
  store: BlockStore
  now?: () => Date
  limits?: Partial<BookingLimits>
  /** False stops a manager cancelling the bookings of others; the requester always may. */
  managerCancel?: boolean
  log?: (message: string) => void
  requestId?: string
}

export type ServiceErrorCode =
  BookingErrorCode | 'forbidden' | 'invalid_event' | 'calendar_not_readable'
export type ServiceResult<T> = ({ ok: true } & T) | { ok: false; code: ServiceErrorCode }

export interface NewBookingRequest {
  resourceId: number
  startAt: string
  endAt: string
  /** The calendar holding the event, as the booker sees it: `/<booker's sub>/<name>/`. */
  eventCalendarPath: string
  eventUid: string
}

const RANK: Record<ResourceRight, number> = { read: 1, book: 2, manage: 3 }
/**
 * The audit reason of a booking approved as it was made. The booker saw it at once, so the
 * updates feed leaves it out (updates.ts).
 */
export const INSTANT_REASON = 'instant'
const SYSTEM_ACTOR = 'system:resources'
/**
 * A declined or cancelled booking that ended earlier than this no longer needs its block removed
 * again; a pending or approved one keeps its block, whenever it was.
 */
const REPAIR_WINDOW_MS = 24 * 60 * 60 * 1000

const labelsByDb = new WeakMap<Database, ReturnType<typeof createBlockLabels>>()

function labelsOf(db: Database): ReturnType<typeof createBlockLabels> {
  let labels = labelsByDb.get(db)
  if (!labels) {
    labels = createBlockLabels(db)
    labelsByDb.set(db, labels)
  }
  return labels
}

const fail = (code: ServiceErrorCode): { ok: false; code: ServiceErrorCode } => ({
  ok: false,
  code,
})

export function rightAtLeast(right: ResourceRight | null, wanted: ResourceRight): boolean {
  return right !== null && RANK[right] >= RANK[wanted]
}

function audit(
  deps: ServiceDeps,
  actorSub: string,
  action: string,
  booking: BookingRow,
  extra: Record<string, unknown> = {},
): void {
  recordAudit(deps.db, {
    actorSub,
    action,
    target: `booking:${booking.id}`,
    details: { bookingId: booking.id, resourceId: booking.resource_id, ...extra },
    requestId: deps.requestId,
  })
}

/** Puts or removes the block so it matches the booking. Never throws; false when the store failed. */
export async function syncBlock(
  deps: ServiceDeps,
  booking: BookingRow,
  options: { actorSub?: string; auditFailure?: boolean } = {},
): Promise<boolean> {
  const log = deps.log ?? ((message: string) => console.warn(message))
  try {
    const ics = buildAvailabilityBlock(booking, labelsOf(deps.db)(booking))
    const path = blockPath(booking.resource_id, booking.block_ref)
    if (ics === null) await deps.store.delete(path)
    else await deps.store.put(path, ics)
    return true
  } catch (error) {
    // The error text may hold a URL or a response body: only its type is logged.
    const kind = error instanceof Error ? error.name : 'error'
    log(`[resources] block of booking ${booking.id} not synced (${kind}); it will be retried`)
    if (options.auditFailure !== false) {
      try {
        audit(deps, options.actorSub ?? SYSTEM_ACTOR, 'resource_booking.block_failed', booking, {
          status: booking.status,
        })
      } catch {
        log(`[resources] audit of the block failure of booking ${booking.id} failed`)
      }
    }
    return false
  }
}

/**
 * Makes the blocks match the database again (a scheduler or a start-up hook calls this): every
 * pending or approved booking, whenever it was, so a resource's calendar keeps its history and a
 * renamed person, group or resource is followed; declined and cancelled ones only while recent.
 * The store writes a block only when its text changed since it last wrote it.
 */
export async function repairBlocks(deps: ServiceDeps): Promise<{ synced: number; failed: number }> {
  const now = (deps.now ?? (() => new Date()))()
  const from = new Date(now.getTime() - REPAIR_WINDOW_MS).toISOString()
  let synced = 0
  let failed = 0
  const bookings = deps.db
    .prepare<[string], BookingRow>(
      `SELECT * FROM calendar_bookings
       WHERE status IN ('pending', 'approved') OR end_at >= ?
       ORDER BY id`,
    )
    .all(from)
  for (const booking of bookings) {
    // Failures are logged, not audited again on every run.
    if (await syncBlock(deps, booking, { auditFailure: false })) synced++
    else failed++
  }
  return { synced, failed }
}

export async function requestBooking(
  deps: ServiceDeps,
  actor: Actor,
  input: NewBookingRequest,
): Promise<ServiceResult<{ booking: BookingRow }>> {
  const { db } = deps
  // A resource the caller may not even read does not exist for them.
  const refusal = (): ServiceResult<never> | null => {
    const right = effectiveResourceRight(db, input.resourceId, actor)
    if (!getResource(db, input.resourceId) || right === null) return fail('not_found')
    return rightAtLeast(right, 'book') ? null : fail('forbidden')
  }
  // The resource rights come first, so a hidden resource stays a 404. The calendar check is async
  // (the path pre-check), so it runs before the transaction, which then looks at the rights again.
  const early = refusal()
  if (early) return early
  // A booking points at a calendar of the booker's own home (a share shows up there too) that the
  // booker can read; a path into a stranger's home is refused.
  if (!input.eventCalendarPath.startsWith(`/${actor.sub}/`)) return fail('invalid_event')
  if (!(await eventCalendarReader(db, actor)(input.eventCalendarPath))) {
    return fail('calendar_not_readable')
  }
  const create = db.transaction((): ServiceResult<{ booking: BookingRow }> => {
    const late = refusal()
    if (late) return late
    const result = createBooking(
      db,
      {
        resourceId: input.resourceId,
        requesterId: actor.id,
        startAt: input.startAt,
        endAt: input.endAt,
        eventCalendarPath: input.eventCalendarPath,
        eventUid: input.eventUid,
      },
      { now: deps.now?.(), limits: deps.limits },
    )
    if (!result.ok) return result
    audit(deps, actor.sub, 'resource_booking.created', result.booking)
    // A resource that needs no approval takes a free slot at once; a taken one waits for a manager.
    if (getResource(db, input.resourceId)?.requires_approval === 0) {
      const approved = approveFreeBooking(db, result.booking.id, null, deps.now?.())
      if (approved) {
        audit(deps, actor.sub, 'resource_booking.approved', approved, {
          automatic: true,
          reason: INSTANT_REASON,
        })
        return { ok: true, booking: approved }
      }
    }
    return result
  })
  const result = create.immediate()
  if (result.ok) await syncBlock(deps, result.booking, { actorSub: actor.sub })
  return result
}

interface Loaded {
  booking: BookingRow
  right: ResourceRight | null
  isRequester: boolean
}

/** The booking if the caller may know of it: its requester, or a manager of its resource. */
function load(deps: ServiceDeps, actor: Actor, id: number): Loaded | null {
  const booking = getBooking(deps.db, id)
  if (!booking) return null
  const right = effectiveResourceRight(deps.db, booking.resource_id, actor)
  const isRequester = booking.requester_id === actor.id
  if (!isRequester && right !== 'manage') return null
  return { booking, right, isRequester }
}

/**
 * A manager approves a pending booking; the pending ones that overlap it are declined. When an
 * approved booking holds the slot, `replace` gives the time to this one: the approved ones are
 * cancelled (a manager cancelling others' bookings, so only while `managerCancel` allows it).
 * Without it the answer is `overlap`.
 */
export async function acceptBooking(
  deps: ServiceDeps,
  actor: Actor,
  id: number,
  options: { replace?: boolean } = {},
): Promise<
  ServiceResult<{ booking: BookingRow; declined: BookingRow[]; cancelled: BookingRow[] }>
> {
  type Accepted = ServiceResult<{
    booking: BookingRow
    declined: BookingRow[]
    cancelled: BookingRow[]
  }>
  const approve = deps.db.transaction((): Accepted => {
    const loaded = load(deps, actor, id)
    if (!loaded) return fail('not_found')
    if (loaded.right !== 'manage') return fail('forbidden')
    if (options.replace && deps.managerCancel === false) {
      const { booking } = loaded
      const held = listApprovedOverlaps(
        deps.db,
        booking.resource_id,
        booking.start_at,
        booking.end_at,
        id,
      )
      if (held.some((other) => other.requester_id !== actor.id)) return fail('forbidden')
    }
    const result = approveBooking(deps.db, id, actor.id, deps.now?.(), {
      replaceApproved: options.replace === true,
    })
    if (!result.ok) return result
    const declined = result.declinedIds.map((declinedId) => getBooking(deps.db, declinedId)!)
    const cancelled = result.cancelledIds.map((cancelledId) => getBooking(deps.db, cancelledId)!)
    for (const other of cancelled) {
      audit(deps, actor.sub, 'resource_booking.cancelled', other, {
        automatic: true,
        reason: 'replaced',
        becauseOfBookingId: id,
      })
    }
    audit(deps, actor.sub, 'resource_booking.approved', result.booking)
    for (const other of declined) {
      audit(deps, actor.sub, 'resource_booking.declined', other, {
        automatic: true,
        reason: 'overlap',
        becauseOfBookingId: id,
      })
    }
    return { ok: true, booking: result.booking, declined, cancelled }
  })
  const result = approve.immediate()
  if (result.ok) {
    for (const booking of [...result.cancelled, result.booking, ...result.declined]) {
      await syncBlock(deps, booking, { actorSub: actor.sub })
    }
  }
  return result
}

/**
 * Approves the waiting bookings of a resource whose approval was just switched off, oldest slot
 * first: each one that overlaps no approved and no other pending booking. Bookings that overlap
 * each other, ended ones and those whose event cannot be found keep waiting for a manager. Runs
 * inside the caller's transaction; the caller syncs the blocks after the commit.
 */
export function approveWaitingBookings(
  deps: ServiceDeps,
  actor: Pick<Actor, 'id' | 'sub'>,
  resourceId: number,
): BookingRow[] {
  const now = (deps.now ?? (() => new Date()))()
  const approved: BookingRow[] = []
  const waiting = listBookingsByResource(deps.db, resourceId, { from: now.toISOString() }, [
    'pending',
  ])
  for (const booking of waiting) {
    if (booking.orphaned_at !== null) continue
    const done = approveFreeBooking(deps.db, booking.id, actor.id, now)
    if (!done) continue
    audit(deps, actor.sub, 'resource_booking.approved', done, {
      automatic: true,
      reason: 'approval_off',
    })
    approved.push(done)
  }
  return approved
}

/**
 * A manager switches whether bookings of the resource wait for approval. Switching it off approves
 * the waiting bookings that are free (`approveWaitingBookings`).
 */
export async function setResourceApproval(
  deps: ServiceDeps,
  actor: Actor,
  resourceId: number,
  requiresApproval: boolean,
): Promise<ServiceResult<{ resource: ResourceRow; approved: BookingRow[] }>> {
  const run = deps.db.transaction(
    (): ServiceResult<{ resource: ResourceRow; approved: BookingRow[] }> => {
      const view = getResourceFor(deps.db, actor, resourceId)
      if (!view) return fail('not_found')
      if (view.right !== 'manage') return fail('forbidden')
      if ((view.resource.requires_approval === 1) === requiresApproval) {
        return { ok: true, resource: view.resource, approved: [] }
      }
      const resource = updateResource(deps.db, resourceId, { requiresApproval })!
      recordAudit(deps.db, {
        actorSub: actor.sub,
        action: 'resource.updated',
        target: `resource:${resourceId}`,
        details: { resourceId, fields: ['requiresApproval'], requiresApproval },
        requestId: deps.requestId,
      })
      const approved = requiresApproval ? [] : approveWaitingBookings(deps, actor, resourceId)
      return { ok: true, resource, approved }
    },
  )
  const result = run.immediate()
  if (result.ok) {
    for (const booking of result.approved) await syncBlock(deps, booking, { actorSub: actor.sub })
  }
  return result
}

export async function declineBooking(
  deps: ServiceDeps,
  actor: Actor,
  id: number,
): Promise<ServiceResult<{ booking: BookingRow }>> {
  return move(deps, actor, id, 'declined')
}

export async function cancelBooking(
  deps: ServiceDeps,
  actor: Actor,
  id: number,
): Promise<ServiceResult<{ booking: BookingRow }>> {
  return move(deps, actor, id, 'cancelled')
}

async function move(
  deps: ServiceDeps,
  actor: Actor,
  id: number,
  to: 'declined' | 'cancelled',
): Promise<ServiceResult<{ booking: BookingRow }>> {
  const run = deps.db.transaction((): ServiceResult<{ booking: BookingRow }> => {
    const loaded = load(deps, actor, id)
    if (!loaded) return fail('not_found')
    // Declining is the manager's decision; cancelling also belongs to the one who asked, and a
    // manager cancels the bookings of others only while the setting allows it.
    const manages = loaded.right === 'manage'
    const allowed =
      to === 'declined' ? manages : loaded.isRequester || (manages && deps.managerCancel !== false)
    if (!allowed) return fail('forbidden')
    const result = transitionBooking(deps.db, id, to, actor.id, deps.now?.())
    if (!result.ok) return result
    audit(deps, actor.sub, `resource_booking.${to}`, result.booking)
    return result
  })
  const result = run.immediate()
  if (result.ok) await syncBlock(deps, result.booking, { actorSub: actor.sub })
  return result
}

/**
 * The booker moves their booking with its event (design §5): the new slot is checked as a new
 * booking's is, and the booking is pending again, so a manager decides on the new time. A resource
 * without approval takes a free slot at once, as when booking. Only the booker, while they may
 * still book the resource; a manager decides on a booking instead of moving it.
 */
export async function moveBooking(
  deps: ServiceDeps,
  actor: Actor,
  id: number,
  slot: { startAt: string; endAt: string },
): Promise<ServiceResult<{ booking: BookingRow; moved: boolean }>> {
  const { db } = deps
  const run = db.transaction((): ServiceResult<{ booking: BookingRow; moved: boolean }> => {
    const loaded = load(deps, actor, id)
    if (!loaded) return fail('not_found')
    if (!loaded.isRequester || !rightAtLeast(loaded.right, 'book')) return fail('forbidden')
    const result = moveBookingSlot(db, id, slot, { now: deps.now?.(), limits: deps.limits })
    if (!result.ok) return result
    if (!result.moved) return { ok: true, booking: result.booking, moved: false }
    const { previous } = result
    audit(deps, actor.sub, 'resource_booking.moved', result.booking, {
      from: { startAt: previous.start_at, endAt: previous.end_at, status: previous.status },
      to: { startAt: result.booking.start_at, endAt: result.booking.end_at },
    })
    if (getResource(db, result.booking.resource_id)?.requires_approval === 0) {
      const approved = approveFreeBooking(db, id, null, deps.now?.())
      if (approved) {
        audit(deps, actor.sub, 'resource_booking.approved', approved, {
          automatic: true,
          reason: INSTANT_REASON,
        })
        return { ok: true, booking: approved, moved: true }
      }
    }
    return { ok: true, booking: result.booking, moved: true }
  })
  const result = run.immediate()
  if (result.ok && result.moved) await syncBlock(deps, result.booking, { actorSub: actor.sub })
  return result
}

export interface ResourceView {
  resource: ResourceRow
  right: ResourceRight
}

/** Active resources the caller may at least read. */
export function listResourcesFor(db: Database, actor: Actor): ResourceView[] {
  const views: ResourceView[] = []
  for (const resource of listResources(db)) {
    const right = effectiveResourceRight(db, resource.id, actor)
    if (right !== null) views.push({ resource, right })
  }
  return views
}

/** The resource if it is active and the caller may read it. */
export function getResourceFor(db: Database, actor: Actor, id: number): ResourceView | null {
  const resource = getResource(db, id)
  if (!resource || resource.active !== 1) return null
  const right = effectiveResourceRight(db, id, actor)
  return right === null ? null : { resource, right }
}

/** A manager sees every booking of the resource, anybody else only their own. */
export function listBookingsFor(
  db: Database,
  actor: Actor,
  resourceId: number,
): { bookings: BookingRow[]; manager: boolean } | null {
  const view = getResourceFor(db, actor, resourceId)
  if (!view) return null
  if (view.right === 'manage') {
    return { bookings: listBookingsByResource(db, resourceId), manager: true }
  }
  const own = listBookingsByRequester(db, actor.id).filter((b) => b.resource_id === resourceId)
  return { bookings: own, manager: false }
}

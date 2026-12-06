// What already takes the slot of a resource chosen in an event dialog (FR-17/18/19), as warning
// lines. The warning informs and never blocks: a booking of a taken time is made as a request,
// and a manager decides (design §5), also over an approved booking.
// Who and what are named only when the availability answer gives them (FR-18): a `blocked` entry
// stays "taken". Pure functions, no Vue.
import type { AvailabilityEntry } from '../../../shared/types/resources-api'
import { t } from '../i18n'
import { formatSlot } from './format'

export interface SlotTaker {
  /** UTC ISO instants. */
  start: string
  end: string
  /** Approved bookings hold the slot; pending ones wait for a manager. */
  pending: boolean
  /** The person who booked, when the viewer may know. */
  who?: string
  /** The title of the booking event, when the viewer has it loaded. */
  what?: string
}

export interface SlotConflict {
  resourceName: string
  takers: SlotTaker[]
}

/** The overlap rule of the server: `[start, end)` meets `[from, to)`. */
export function overlaps(a: { start: string; end: string }, from: string, to: string): boolean {
  return Date.parse(a.start) < Date.parse(to) && Date.parse(a.end) > Date.parse(from)
}

/**
 * The availability entries of one resource that take the slot, with names where allowed. The
 * event's own bookings (`ownUid`, when it is edited) do not count.
 */
export function takersFromEntries(
  entries: readonly AvailabilityEntry[],
  slot: { startAt: string; endAt: string },
  options: { ownUid?: string; titleOf?: (uid: string) => string | undefined } = {},
): SlotTaker[] {
  return entries
    .filter((entry) => overlaps(entry, slot.startAt, slot.endAt))
    .filter((entry) => !(options.ownUid && entry.eventUid === options.ownUid))
    .map((entry) => {
      const what = entry.blocked || !entry.eventUid ? undefined : options.titleOf?.(entry.eventUid)
      return {
        start: entry.start,
        end: entry.end,
        pending: entry.status === 'pending',
        ...(entry.blocked || !entry.requesterName ? {} : { who: entry.requesterName }),
        ...(what ? { what } : {}),
      }
    })
    .sort((a, b) => a.start.localeCompare(b.start))
}

function takerLine(resource: string, taker: SlotTaker, zone: string): string {
  const slot = formatSlot(taker.start, taker.end, zone)
  const { who, what } = taker
  if (taker.pending) {
    if (who && what)
      return t('{resource} is requested by {who} for “{what}”, {slot}, waiting for approval.', {
        resource,
        who,
        what,
        slot,
      })
    if (who)
      return t('{resource} is requested by {who}, {slot}, waiting for approval.', {
        resource,
        who,
        slot,
      })
    return t('{resource} is already requested, {slot}, waiting for approval.', { resource, slot })
  }
  if (who && what)
    return t('{resource} is booked by {who} for “{what}”, {slot}.', { resource, who, what, slot })
  if (who) return t('{resource} is booked by {who}, {slot}.', { resource, who, slot })
  if (what) return t('{resource} is booked for “{what}”, {slot}.', { resource, what, slot })
  return t('{resource} is already booked, {slot}.', { resource, slot })
}

/** One line per booking that takes the slot, then what saving will do; empty when it is free. */
export function conflictLines(conflicts: readonly SlotConflict[], zone: string): string[] {
  const lines = conflicts.flatMap((conflict) =>
    conflict.takers.map((taker) => takerLine(conflict.resourceName, taker, zone)),
  )
  if (lines.length === 0) return []
  lines.push(t('If you book anyway, your booking waits until a manager decides.'))
  return lines
}

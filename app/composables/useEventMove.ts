/**
 * Moving and resizing an event by dragging it in the calendar (FR-36), on a desktop: the time
 * changes, the calendar stays. Whether an event may be dragged is what decides whether it may be
 * edited (`eventWriteAccess`): busy blocks, subscriptions, read-only shares and calendars that
 * cannot be written here stay put. A drop saves at once, through the same edit as the event's
 * Edit dialog (`useEventWrites().edit`); a repeating event first asks "which events?"
 * (EventMoveDialogs.vue), and Cancel puts it back. A failed save puts it back and says why. In demo
 * mode the event moves in memory. The keyboard and the phone change the time with Edit. A booked
 * resource moves with the event (`useEventBooking().follow`).
 */
import type { CalendarEvent } from '../../shared/types/calendar'
import { t, tv } from '~/utils/i18n'
import { isSameRange, movedRange, type DroppedTimes } from '~/utils/writes/move'
import { SUCCESS_TITLES } from '~/utils/writes/messages'
import { eventTargetOf, eventWriteAccess } from '~/utils/writes/rules'
import type { EventTarget, ScopeChoice } from '~/utils/writes/types'
import type { WallClockRange } from '~/utils/ical/write-types'

interface PendingMove {
  event: CalendarEvent
  when: WallClockRange
  target: EventTarget
  revert: () => void
}

/** The move that waits for "which events?" (a repeating event); null when none does. */
export function usePendingMove() {
  return useState<PendingMove | null>('event-move-pending', () => null)
}

/** A save is running: no other drag starts until it is done. */
export function useMoveSaving() {
  return useState<boolean>('event-move-saving', () => false)
}

export function useEventMove() {
  const state = useCalendarState()
  const { live, edit } = useEventWrites()
  const pending = usePendingMove()
  const saving = useMoveSaving()
  const toast = useToast()
  const booking = useEventBooking()

  /** Whether `event` may be dragged: it may be edited here. */
  function mayMove(event: CalendarEvent): boolean {
    if (!live.value) {
      // Demo mode: the calendars in memory have no address to check; the same rules by their kind.
      const calendar = state.calendarById.value.get(event.calendarId)
      return (
        !!calendar &&
        calendar.type === 'caldav' &&
        !calendar.readOnly &&
        !calendar.freeBusyOnly &&
        !event.isBlocked &&
        !event.recurring
      )
    }
    return eventWriteAccess(event, state.calendarById.value).allowed
  }

  async function save(move: PendingMove, scope: ScopeChoice | null) {
    saving.value = true
    try {
      const outcome = await edit({ target: move.target, scope, changes: { when: move.when } })
      if (!outcome.ok) {
        move.revert()
        toast.add({
          title: t('The event could not be moved'),
          description: outcome.failure.message,
          icon: 'i-lucide-triangle-alert',
          color: 'error',
        })
        return
      }
      // A booked resource moves with the event (design §5).
      const followed = await booking.follow(move.event, move.when, move.target)
      if (followed && !followed.ok) {
        toast.add({
          title: t('The booking did not move with the event'),
          description: followed.text,
          icon: 'i-lucide-triangle-alert',
          color: 'error',
        })
      }
      toast.add({
        title: tv(SUCCESS_TITLES.updated),
        description: [move.event.title, followed?.ok ? followed.text : '']
          .filter(Boolean)
          .join('. '),
        icon: 'i-lucide-check',
      })
    } finally {
      saving.value = false
    }
  }

  /**
   * A drop or a resize: `dropped` is where FullCalendar put the event, `revert` puts it back.
   * Saves at once, asks first for a repeating event, or only puts it back when nothing changed.
   */
  function move(event: CalendarEvent, dropped: DroppedTimes, revert: () => void) {
    const when = movedRange(event, dropped)
    if (isSameRange(event, when)) return
    if (!live.value) {
      state.moveEventInMemory(event.id, when)
      return
    }
    const target = eventTargetOf(event, state.calendarById.value)
    if (!target || saving.value || pending.value) {
      revert()
      return
    }
    const next = { event: { ...event }, when, target, revert }
    if (target.recurring) pending.value = next
    else void save(next, null)
  }

  /** The answer to "which events?"; null puts the event back. */
  function decide(scope: ScopeChoice | null) {
    const move = pending.value
    pending.value = null
    if (!move) return
    if (scope === null) move.revert()
    else void save(move, scope)
  }

  return { mayMove, move, decide, pending, saving }
}

// The booking of an event, bound to the app: its status as the server has it now, cancelling it
// from the edit dialog, and correcting the event's marks (design §5). The logic and its tests are
// in app/utils/resources/event-booking.ts. Live mode only: the demo's events carry no marks, so
// nothing here asks the API there.
import { useAuth } from '~/composables/useAuth'
import { useAuthFetch } from '~/composables/useAuthFetch'
import { useCalDav } from '~/composables/useCalDav'
import { useLiveStatus } from '~/composables/useLiveCalendar'
import type { CalendarEvent } from '../../shared/types/calendar'
import type { BookingMarks, ReadEvent } from '~/utils/ical/x-properties'
import { t } from '~/utils/i18n'
import { describeBookingRefusal, describeDecisionFailure } from '~/utils/resources/errors'
import {
  correctMarkStatus,
  marksHoldResource,
  statusInList,
  type ListedBooking,
} from '~/utils/resources/event-booking'
import { slotOf } from '~/utils/resources/slot'
import { parseApiError } from '~/utils/settings/api-errors'
import type { WallClockRange } from '~/utils/ical/write-types'
import type { BookingStatus } from '~/utils/resources/types'

type MarkedBooking = BookingMarks & { bookingId: number }

export function useEventBooking() {
  const api = useAuthFetch()
  const caldav = useCalDav()
  const { isDemo } = useAuth()
  const { refresh } = useLiveStatus()
  const { resources } = useCalendarState()
  const timeZone = useDisplayTimeZone()
  /** Booking id → status as the server answered; missing while unknown or not the caller's to see. */
  const known = useState<Record<number, BookingStatus>>('event-booking-status', () => ({}))

  const marked = (marks: BookingMarks | undefined): marks is MarkedBooking =>
    marks?.bookingId !== undefined

  function statusOf(marks: BookingMarks | undefined): BookingStatus | null {
    return marked(marks) ? (known.value[marks.bookingId] ?? null) : null
  }

  /** Asks the server; a failure leaves the status unknown (the marks are shown then). */
  async function load(marks: BookingMarks | undefined): Promise<void> {
    if (isDemo.value || !marked(marks)) return
    try {
      const answer = await api<{ bookings: ListedBooking[] }>(
        `/api/resources/${marks.resourceId}/bookings`,
      )
      const status = statusInList(answer.bookings, marks.bookingId)
      const others = Object.entries(known.value).filter(([id]) => Number(id) !== marks.bookingId)
      known.value = Object.fromEntries(status ? [...others, [marks.bookingId, status]] : others)
    } catch {
      // Unknown: the dialog falls back to the marks and offers no cancel.
    }
  }

  /** The event shows the change after the next reload of its calendar. */
  async function reload(calendarHref: string): Promise<void> {
    caldav?.reader.invalidate(calendarHref)
    try {
      await refresh({ external: false })
    } catch {
      // The loader reports its own failure.
    }
  }

  /**
   * Writes the server's status into the marks of the event at `href` when they differ. Best
   * effort: the database is the truth, the marks are a copy. True when the event was written.
   */
  async function correctMarks(
    marks: BookingMarks | undefined,
    href: string,
    calendarHref: string,
  ): Promise<boolean> {
    const status = statusOf(marks)
    if (!caldav?.client || !marked(marks) || !status) return false
    try {
      const written = await correctMarkStatus(caldav.client, href, marks, status)
      if (written) await reload(calendarHref)
      return written
    } catch {
      return false
    }
  }

  /** Cancels the booking the marks name, then marks the event with it. */
  async function cancel(
    marks: BookingMarks | undefined,
    href: string,
    calendarHref: string,
  ): Promise<{ ok: true } | { ok: false; message: string }> {
    if (isDemo.value || !marked(marks)) {
      return { ok: false, message: t('This booking cannot be cancelled here.') }
    }
    try {
      await api(`/api/resources/${marks.resourceId}/bookings/${marks.bookingId}/cancel`, {
        method: 'POST',
      })
    } catch (cause) {
      void load(marks)
      return { ok: false, message: describeDecisionFailure(cause, 'cancel') }
    }
    known.value = { ...known.value, [marks.bookingId]: 'cancelled' }
    // The resource calendar and the event's marks follow; both are best effort.
    if (!(await correctMarks(marks, href, calendarHref))) await reload(calendarHref)
    return { ok: true }
  }

  /**
   * The booking of a saved event follows the event's new time (design §5): pending again unless
   * the resource needs no approval and the time is free; the marks get its status. A sentence for
   * the toast, or null when the event books nothing that moves: a series (its marks cover all of
   * it), an ended booking, or one that is not the caller's to move (the server answers 403 or 404;
   * the managers' queue picks it up as before). A refusal leaves the booking at its old time.
   */
  async function follow(
    event: CalendarEvent,
    when: WallClockRange,
    where: { href: string; calendarHref: string },
  ): Promise<{ ok: boolean; text: string } | null> {
    const marks = (event as ReadEvent).bookingMarks
    if (isDemo.value || event.recurring || !marked(marks)) return null
    if (statusOf(marks) === null) await load(marks)
    if (!marksHoldResource(marks, statusOf(marks))) return null
    const name =
      resources.value.find((item) => item.id === String(marks.resourceId))?.name ??
      t('The resource')
    let answer: { booking: { status: BookingStatus }; moved: boolean }
    try {
      answer = await api(`/api/resources/${marks.resourceId}/bookings/${marks.bookingId}/move`, {
        method: 'POST',
        body: slotOf(when, timeZone.value),
      })
    } catch (cause) {
      void load(marks)
      const { status } = parseApiError(cause)
      if (status === 403 || status === 404) return null
      const reason = describeBookingRefusal(cause)
      return {
        ok: false,
        text: t('{name} stays booked at the old time: {reason}.', { name, reason }),
      }
    }
    known.value = { ...known.value, [marks.bookingId]: answer.booking.status }
    if (!answer.moved) return null
    if (!(await correctMarks(marks, where.href, where.calendarHref)))
      await reload(where.calendarHref)
    return {
      ok: true,
      text:
        answer.booking.status === 'approved'
          ? t('{name} moved with the event.', { name })
          : t('{name} moved with the event and waits for approval.', { name }),
    }
  }

  return { statusOf, load, cancel, correctMarks, follow }
}

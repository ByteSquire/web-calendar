// The booking an event's marks name, as the server has it now (design §5). The marks are a copy
// the browser writes when it books; a manager's decision, a cancellation or the reconcile pass
// change the booking in the database only. The edit dialog asks the server and corrects the copy
// when it writes the event anyway (a save, or a cancellation from the dialog). Injected services,
// no Vue.
import { setBookingMarks } from '../ical/booking-marks'
import type { BookingMarks } from '../ical/x-properties'
import type { BookingStatus } from './types'

/** A booking as `GET /api/resources/:id/bookings` lists it; only what this needs. */
export interface ListedBooking {
  id: number
  status: BookingStatus
}

/** The status of `bookingId` in the list, or null when the caller cannot see that booking. */
export function statusInList(
  bookings: readonly ListedBooking[],
  bookingId: number,
): BookingStatus | null {
  return bookings.find((item) => item.id === bookingId)?.status ?? null
}

/** Pending or approved: the resource is still held for the event. */
export function isActiveBooking(status: BookingStatus | undefined | null): boolean {
  return status === 'pending' || status === 'approved'
}

/**
 * The status to show for the marks: the server's when known, else what the marks say. Marks
 * without a status count as active (an older copy, or a write cut short).
 */
export function shownStatus(
  marks: BookingMarks | undefined,
  known: BookingStatus | null | undefined,
): BookingStatus | undefined {
  if (!marks) return undefined
  return known ?? marks.status
}

/** Whether the marks still hold the resource for the event (a new booking may not replace them). */
export function marksHoldResource(
  marks: BookingMarks | undefined,
  known: BookingStatus | null | undefined,
): boolean {
  if (!marks) return false
  const status = shownStatus(marks, known)
  return status === undefined || isActiveBooking(status)
}

export interface MarkClient {
  getObject: (url: string) => Promise<{ data: string; etag: string }>
  putObject: (args: { url: string; data: string; etag: string }) => Promise<unknown>
}

/**
 * Writes `status` into the marks of the event at `url` when they say something else. True when the
 * event was written. Throws what the client throws; the caller decides whether that matters.
 */
export async function correctMarkStatus(
  client: MarkClient,
  url: string,
  marks: BookingMarks & { bookingId: number },
  status: BookingStatus,
): Promise<boolean> {
  if (marks.status === status) return false
  const object = await client.getObject(url)
  const data = setBookingMarks(object.data, { ...marks, status })
  if (data === object.data) return false
  await client.putObject({ url, data, etag: object.etag })
  return true
}

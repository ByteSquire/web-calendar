// The warning of an event dialog that a chosen resource is already taken at the chosen time
// (FR-17): live mode asks the availability route for the chosen resources and the slot, after a
// short pause in typing; demo mode reads the local bookings and the resource events. A failed
// question shows no warning: the warning is a convenience, the server decides when it books.
import type { AvailabilityResponse } from '../../shared/types/resources-api'
import { useAuthFetch } from '~/composables/useAuthFetch'
import { useServerConfigState } from '~/composables/useServerConfigState'
import { isLiveConfig } from '~/utils/live/seed'
import { availabilityRanges, isResourceCalendarId } from '~/utils/resources/availability'
import {
  conflictLines,
  overlaps,
  takersFromEntries,
  type SlotConflict,
  type SlotTaker,
} from '~/utils/resources/conflicts'
import type { BookingRow } from '~/utils/resources/rows'
import { slotOf, type BookingSlot } from '~/utils/resources/slot'
import type { BookableResource } from '~/utils/resources/types'

/** A pause this long in changing the time or the resources asks again. */
const ASK_PAUSE_MS = 400

export interface SlotConflictArgs {
  /** The resources chosen in the dialog. */
  chosen: () => readonly BookableResource[]
  /** The event's time as the form has it; null (or a throw) while it is not a valid range. */
  range: () => { start: string; end: string; allDay: boolean } | null
  /** The event being edited: its own bookings do not count. */
  own?: () => { id: string; uid: string } | null
}

export function useSlotConflicts(args: SlotConflictArgs) {
  const live = isLiveConfig(useServerConfigState().value)
  const api = useAuthFetch()
  const { events } = useCalendarState()
  const zone = useDisplayTimeZone()
  const demoRows = useState<BookingRow[] | null>('demo-booking-rows', () => null)
  const conflicts = ref<SlotConflict[]>([])

  // A half-typed date makes the range or the slot throw: no slot then, and no question.
  const slot = computed((): BookingSlot | null => {
    try {
      const range = args.range()
      if (!range) return null
      const value = slotOf(range, zone.value)
      return Date.parse(value.endAt) > Date.parse(value.startAt) ? value : null
    } catch {
      return null
    }
  })

  function demoTakers(resourceId: string, at: BookingSlot): SlotTaker[] {
    const own = args.own?.()
    const fromEvents = events.value
      .filter((event) => event.resourceId === resourceId && event.id !== own?.id)
      .flatMap((event) => {
        const { startAt, endAt } = slotOf(event, zone.value)
        const taker = { start: startAt, end: endAt, pending: event.status === 'tentative' }
        if (!overlaps(taker, at.startAt, at.endAt)) return []
        return [event.isBlocked ? taker : { ...taker, what: event.title }]
      })
    const fromRows = (demoRows.value ?? [])
      .filter((row) => row.resourceId === resourceId)
      .filter((row) => row.status === 'pending' || row.status === 'approved')
      .filter((row) => overlaps(row, at.startAt, at.endAt))
      .map((row) => ({
        start: row.start,
        end: row.end,
        pending: row.status === 'pending',
        who: row.requesterName,
      }))
    return [...fromEvents, ...fromRows].sort((a, b) => a.start.localeCompare(b.start))
  }

  /** Titles of the events the browser has, for the bookings the viewer may know about. */
  function titleOf(uid: string): string | undefined {
    return events.value.find(
      (event) => event.uid === uid && !event.isBlocked && !isResourceCalendarId(event.calendarId),
    )?.title
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  let asked = 0

  async function ask(): Promise<void> {
    const token = ++asked
    const chosen = args.chosen()
    const at = slot.value
    if (chosen.length === 0 || !at) {
      conflicts.value = []
      return
    }
    if (!live) {
      conflicts.value = chosen
        .map((item) => ({ resourceName: item.name, takers: demoTakers(item.id, at) }))
        .filter((conflict) => conflict.takers.length > 0)
      return
    }
    // The route answers at most 62 days; a booking is far shorter, so the first piece will do.
    const [range] = availabilityRanges(new Date(at.startAt), new Date(at.endAt), 1)
    if (!range) return
    try {
      const answer = await api<AvailabilityResponse>('/api/resources/availability', {
        query: { ...range, resource: chosen.map((item) => item.id).join(',') },
      })
      if (token !== asked) return
      const ownUid = args.own?.()?.uid
      conflicts.value = chosen.flatMap((item) => {
        const entries =
          answer.resources.find((resource) => String(resource.resourceId) === item.id)?.entries ??
          []
        const takers = takersFromEntries(entries, at, { ownUid, titleOf })
        return takers.length > 0 ? [{ resourceName: item.name, takers }] : []
      })
    } catch {
      if (token === asked) conflicts.value = []
    }
  }

  watch(
    () => [args.chosen().map((item) => item.id), slot.value?.startAt, slot.value?.endAt],
    () => {
      clearTimeout(timer)
      if (args.chosen().length === 0 || !slot.value) {
        asked++
        conflicts.value = []
        return
      }
      timer = setTimeout(() => void ask(), live ? ASK_PAUSE_MS : 0)
    },
    { immediate: true, deep: true },
  )
  onBeforeUnmount(() => clearTimeout(timer))

  const lines = computed(() => conflictLines(conflicts.value, zone.value))
  return { lines }
}

// The data of the page "Resource bookings" (FR-19): pending requests to decide for managers, the
// viewer's own bookings to cancel, and whether bookings of each managed resource need approval.
// Live mode asks the resource routes; demo mode keeps the rows and the settings in local state and
// makes no request. The viewer's rights decide what is shown; the routes check.
import { Temporal } from 'temporal-polyfill'
import type { BookingRequestsResponse } from '../../shared/types/resources-api'
import { useAuthFetch } from '~/composables/useAuthFetch'
import { useLiveStatus } from '~/composables/useLiveCalendar'
import { N_, t, tc } from '~/utils/i18n'
import { useServerConfigState } from '~/composables/useServerConfigState'
import { isLiveConfig } from '~/utils/live/seed'
import { describeDecisionFailure } from '~/utils/resources/errors'
import {
  acceptLocal,
  approveFreeLocal,
  fromListedBooking,
  fromRequest,
  isFreeLocal,
  ownBookings,
  pendingRequests,
  seedDemoRows,
  setStatusLocal,
  withOverlaps,
  type BookingRow,
} from '~/utils/resources/rows'
import type { AcceptAnswer, ApiBooking, ApiResource } from '~/utils/resources/types'
import { describeError } from '~/utils/settings/api-errors'

export type DecisionResult = { ok: true; message: string } | { ok: false; message: string }

/** A resource the viewer manages, with its approval setting. */
export interface ManagedResource {
  id: string
  name: string
  requiresApproval: boolean
}

export function useResourceBookings() {
  const live = isLiveConfig(useServerConfigState().value)
  const api = useAuthFetch()
  const { refresh } = useLiveStatus()
  const zone = useDisplayTimeZone()

  /** Demo rows: they outlive the page (a booking made in the form shows up here). */
  const demoRows = useState<BookingRow[] | null>('demo-booking-rows', () => null)
  const liveRows = ref<BookingRow[]>([])
  const loaded = ref(false)
  const loading = ref(false)
  const error = ref('')
  /** Manages at least one resource (known once loaded; always in demo mode). */
  const manages = ref(!live)
  const liveManaged = ref<ManagedResource[]>([])
  /** Demo mode: resources whose bookings need no approval, by id (all need it at first). */
  const demoNoApproval = useState<string[]>('demo-no-approval', () => [])
  const { resources: demoResources } = useCalendarState()
  const managed = computed((): ManagedResource[] =>
    live
      ? liveManaged.value
      : demoResources.value.map((resource) => ({
          id: resource.id,
          name: resource.name,
          requiresApproval: !demoNoApproval.value.includes(resource.id),
        })),
  )

  if (!live && demoRows.value === null) {
    demoRows.value = seedDemoRows(Temporal.Now.plainDateISO(zone.value), zone.value)
  }

  const rows = computed(() => (live ? liveRows.value : (demoRows.value ?? [])))
  const requests = computed(() => pendingRequests(rows.value))
  const mine = computed(() => ownBookings(rows.value, new Date()))

  async function load(): Promise<void> {
    if (!live) {
      loaded.value = true
      return
    }
    loading.value = true
    error.value = ''
    try {
      const [requestAnswer, resourceAnswer, me] = await Promise.all([
        api<BookingRequestsResponse>('/api/resources/requests'),
        api<{ resources: ApiResource[] }>('/api/resources'),
        api<{ id: number }>('/api/me'),
      ])
      const own = await Promise.all(
        resourceAnswer.resources
          .filter((resource) => resource.right !== 'read')
          .map(async (resource) => {
            const answer = await api<{ bookings: ApiBooking[] }>(
              `/api/resources/${resource.id}/bookings`,
            )
            return answer.bookings.flatMap(
              (booking) =>
                fromListedBooking(
                  booking,
                  { id: String(resource.id), name: resource.name },
                  me.id,
                ) ?? [],
            )
          }),
      )
      liveManaged.value = resourceAnswer.resources
        .filter((resource) => resource.right === 'manage')
        .map((resource) => ({
          id: String(resource.id),
          name: resource.name,
          requiresApproval: resource.requiresApproval,
        }))
      manages.value = liveManaged.value.length > 0
      liveRows.value = [...requestAnswer.requests.map(fromRequest), ...own.flat()]
      loaded.value = true
    } catch (cause) {
      error.value = describeError(cause, N_('load the bookings'))
    } finally {
      loading.value = false
    }
  }

  /** The calendar shows the new state of the resource at once. */
  function reloadCalendar(): void {
    if (live) void refresh({ external: false })
  }

  async function post(row: BookingRow, action: 'accept' | 'decline' | 'cancel', body?: object) {
    return api<AcceptAnswer | { booking: ApiBooking }>(
      `/api/resources/${row.resourceId}/bookings/${row.id}/${action}`,
      { method: 'POST', ...(body ? { body } : {}) },
    )
  }

  function dropRows(ids: ReadonlySet<number>): void {
    liveRows.value = liveRows.value.filter((item) => !ids.has(item.id))
  }

  /**
   * Approves a request. When the page showed an approved booking at that time (`clashes`), the
   * manager gives the time to this request: the approved one is cancelled (`replace`).
   */
  async function accept(row: BookingRow): Promise<DecisionResult> {
    if (!live) {
      const result = acceptLocal(demoRows.value ?? [], row.id)
      demoRows.value = result.rows
      return {
        ok: true,
        message: acceptMessage(row, result.declined.length, result.cancelled),
      }
    }
    try {
      const replace = row.clashes.length > 0
      const answer = (await post(row, 'accept', replace ? { replace } : undefined)) as AcceptAnswer
      dropRows(new Set([row.id, ...answer.declined.map((item) => item.id)]))
      reloadCalendar()
      const cancelled = (answer.cancelled ?? []).map((item) => ({
        requesterName: item.requester.name || item.requester.username || '',
      }))
      return { ok: true, message: acceptMessage(row, answer.declined.length, cancelled) }
    } catch (cause) {
      // The request was decided elsewhere or is gone: show what the server has now.
      void load()
      return { ok: false, message: describeDecisionFailure(cause, 'accept') }
    }
  }

  async function decide(row: BookingRow, action: 'decline' | 'cancel'): Promise<DecisionResult> {
    const done = action === 'decline' ? 'declined' : 'cancelled'
    const message =
      action === 'decline'
        ? t('Booking of {name} declined.', { name: row.resourceName })
        : t('Booking of {name} cancelled.', { name: row.resourceName })
    if (!live) {
      demoRows.value = setStatusLocal(demoRows.value ?? [], row.id, done)
      return { ok: true, message }
    }
    try {
      await post(row, action)
      dropRows(new Set([row.id]))
      reloadCalendar()
      return { ok: true, message }
    } catch (cause) {
      void load()
      return { ok: false, message: describeDecisionFailure(cause, action) }
    }
  }

  /**
   * Switches whether bookings of a managed resource wait for approval. Switching it off approves
   * the waiting bookings that overlap nothing; the list then shows what is still waiting.
   */
  async function setApproval(
    resource: ManagedResource,
    requiresApproval: boolean,
  ): Promise<DecisionResult> {
    if (!live) {
      demoNoApproval.value = requiresApproval
        ? demoNoApproval.value.filter((id) => id !== resource.id)
        : [...new Set([...demoNoApproval.value, resource.id])]
      let approved = 0
      if (!requiresApproval) {
        const result = approveFreeLocal(demoRows.value ?? [], resource.id, new Date())
        demoRows.value = result.rows
        approved = result.approved.length
      }
      return { ok: true, message: approvalMessage(resource.name, requiresApproval, approved) }
    }
    try {
      const answer = await api<{ resource: ApiResource; approved: ApiBooking[] }>(
        `/api/resources/${resource.id}/approval`,
        { method: 'PUT', body: { requiresApproval } },
      )
      liveManaged.value = liveManaged.value.map((item) =>
        item.id === resource.id
          ? { ...item, requiresApproval: answer.resource.requiresApproval }
          : item,
      )
      // The approved ones leave the requests, and the viewer's own among them are now approved.
      if (answer.approved.length > 0) {
        reloadCalendar()
        void load()
      }
      return {
        ok: true,
        message: approvalMessage(resource.name, requiresApproval, answer.approved.length),
      }
    } catch (cause) {
      return {
        ok: false,
        message: describeError(cause, N_('change whether bookings need approval')),
      }
    }
  }

  /**
   * Demo mode: a booking made in the event form. It waits for approval like a real one, unless the
   * resource needs none and nothing else is booked or requested then. Returns its status.
   */
  function addDemoBooking(args: {
    resourceId: string
    resourceName: string
    start: string
    end: string
    requesterName: string
  }): 'pending' | 'approved' {
    if (live) return 'pending'
    const rows = demoRows.value ?? []
    const nextId = Math.max(9000, ...rows.map((row) => row.id)) + 1
    const row: BookingRow = {
      id: nextId,
      ...args,
      status: 'pending',
      mine: true,
      createdAt: new Date().toISOString(),
      orphaned: false,
      overlapIds: [],
      clashes: [],
    }
    const instant = demoNoApproval.value.includes(args.resourceId) && isFreeLocal(rows, row)
    const status = instant ? 'approved' : 'pending'
    demoRows.value = withOverlaps([...rows, { ...row, status }])
    return status
  }

  return {
    live,
    requests,
    mine,
    loaded,
    manages,
    managed,
    setApproval,
    loading,
    error,
    load,
    accept,
    decline: (row: BookingRow) => decide(row, 'decline'),
    cancel: (row: BookingRow) => decide(row, 'cancel'),
    addDemoBooking,
  }
}

function approvalMessage(name: string, requiresApproval: boolean, approved: number): string {
  if (requiresApproval) return t('Bookings of {name} need approval again.', { name })
  if (approved === 0) return t('Bookings of {name} no longer need approval.', { name })
  return tc(
    'Bookings of {name} no longer need approval. {count} waiting booking was approved. | Bookings of {name} no longer need approval. {count} waiting bookings were approved.',
    approved,
    { name },
  )
}

function acceptMessage(
  row: BookingRow,
  declined: number,
  cancelled: readonly { requesterName: string }[] = [],
): string {
  const name = row.resourceName
  const parts = [
    declined === 0
      ? t('Booking of {name} approved.', { name })
      : tc(
          'Booking of {name} approved. {count} overlapping request was declined and the requesters were told. | Booking of {name} approved. {count} overlapping requests were declined and the requesters were told.',
          declined,
          { name },
        ),
  ]
  if (cancelled.length > 0) {
    parts.push(
      t('The booking of {names} at that time was cancelled, and they were told.', {
        names: cancelled.map((item) => item.requesterName).join(', '),
      }),
    )
  }
  return parts.join(' ')
}

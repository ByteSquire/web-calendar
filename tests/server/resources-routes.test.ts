// @vitest-environment node
// The resource routes through the real frame: authentication, the admin guard, validation, rights
// by group, and the block store behind the booking routes (all with fakes).
import type { Database } from 'better-sqlite3'
import { createApp, createRouter, toWebHandler, type EventHandler } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import approvalPut from '../../server/api/resources/[id]/approval.put'
import acceptRoute from '../../server/api/resources/[id]/bookings/[bookingId]/accept.post'
import cancelRoute from '../../server/api/resources/[id]/bookings/[bookingId]/cancel.post'
import moveRoute from '../../server/api/resources/[id]/bookings/[bookingId]/move.post'
import bookingsGet from '../../server/api/resources/[id]/bookings.get'
import bookingsPost from '../../server/api/resources/[id]/bookings.post'
import resourceGet from '../../server/api/resources/[id].get'
import resourcesGet from '../../server/api/resources/index.get'
import adminAclPut from '../../server/api/admin/resources/[id]/acl.put'
import adminPut from '../../server/api/admin/resources/[id].put'
import adminDeactivate from '../../server/api/admin/resources/[id]/deactivate.post'
import adminCreate from '../../server/api/admin/resources/index.post'
import { listAuditEntries } from '../../server/db/audit-log'
import { getUserinfoClient } from '../../server/utils/api/userinfo-service'
import { insertCustomGroup, replaceGroupMembers } from '../../server/db/groups'
import { setDb } from '../../server/utils/db'
import { setBlockStore } from '../../server/utils/resources/store'
import { openTestDb, seedUserinfoEndpoint } from './api-fixtures'
import { resetConfiguredLimits } from '../../server/utils/configured-limits'

vi.mock('../../server/utils/auth/nitro', async () => {
  const { createError } = await import('h3')
  return {
    requireUser: async (event: { headers: Headers }) => {
      const match = /^Bearer test-(\S+)$/.exec(event.headers.get('authorization') ?? '')
      if (!match) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
      return { sub: `sub-${match[1]}`, via: 'bearer' as const }
    },
  }
})

// The per-actor limits have their own tests (admin-guard.test.ts); this file makes more calls than
// one bucket holds.
vi.mock('../../server/utils/api/admin-limit', () => ({
  createAdminLimiter: () => ({ take: () => null }),
}))

const settings = vi.hoisted(() => ({ managerCancel: true }))

vi.mock('../../server/utils/api/config', () => ({
  apiConfig: () => ({
    tokenHashKey: 'test-hash-key',
    oidcIssuer: 'https://idm.test/oauth2/openid/web-calendar',
    adminGroup: 'calendar_admins',
    managerCancel: settings.managerCancel,
  }),
}))

const GROUPS: Record<string, string[]> = {
  admin: ['calendar_admins'],
  alice: [],
  bob: [],
  manager: ['facility@idm.test'],
}

let db: Database
let handle: (request: Request) => Promise<Response>
let blocks: Map<string, string>

function mount() {
  const router = createRouter()
  const add = (path: string, handler: EventHandler, method: 'get' | 'post' | 'put') =>
    router.add(path, handler, method)
  add('/api/resources', resourcesGet, 'get')
  add('/api/resources/:id', resourceGet, 'get')
  add('/api/resources/:id/bookings', bookingsGet, 'get')
  add('/api/resources/:id/bookings', bookingsPost, 'post')
  add('/api/resources/:id/bookings/:bookingId/accept', acceptRoute, 'post')
  add('/api/resources/:id/bookings/:bookingId/cancel', cancelRoute, 'post')
  add('/api/resources/:id/bookings/:bookingId/move', moveRoute, 'post')
  add('/api/resources/:id/approval', approvalPut, 'put')
  add('/api/admin/resources/:id', adminPut, 'put')
  add('/api/admin/resources', adminCreate, 'post')
  add('/api/admin/resources/:id/acl', adminAclPut, 'put')
  add('/api/admin/resources/:id/deactivate', adminDeactivate, 'post')
  handle = toWebHandler(createApp().use(router))
}

beforeEach(() => {
  settings.managerCancel = true
  db = openTestDb()
  setDb(db)
  blocks = new Map()
  setBlockStore({
    async put(path, ics) {
      blocks.set(path, ics)
    },
    async delete(path) {
      blocks.delete(path)
    },
  })
  mount()
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (_input, init) => {
      const name = (new Headers(init?.headers).get('authorization') ?? '').replace(
        /^Bearer test-/,
        '',
      )
      return new Response(JSON.stringify({ sub: `sub-${name}`, groups: GROUPS[name] ?? [] }), {
        status: 200,
      })
    }),
  )
  getUserinfoClient().clear()
  seedUserinfoEndpoint()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  setBlockStore(undefined)
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  resetConfiguredLimits()
  vi.restoreAllMocks()
  db.close()
})

function call(who: string, method: string, path: string, body?: unknown) {
  return handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: { authorization: `Bearer test-${who}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  )
}

async function createRoom(): Promise<number> {
  const response = await call('admin', 'POST', '/api/admin/resources', {
    name: 'Room',
    type: 'room',
  })
  expect(response.status).toBe(201)
  return ((await response.json()) as { id: number }).id
}

function slotBody(offsetHours = 0) {
  const start = new Date(Date.now() + 2 * 86_400_000 + offsetHours * 3_600_000)
  start.setUTCMinutes(0, 0, 0)
  return {
    startAt: start.toISOString(),
    endAt: new Date(start.getTime() + 3_600_000).toISOString(),
    eventCalendarPath: '/caldav/sub-alice/work/',
    eventUid: `uid-${offsetHours}`,
  }
}

describe('admin routes', () => {
  it('refuse a user who is not an admin', async () => {
    expect(
      (await call('alice', 'POST', '/api/admin/resources', { name: 'x', type: 'room' })).status,
    ).toBe(403)
    expect(db.prepare('SELECT COUNT(*) AS n FROM resources').get()).toEqual({ n: 0 })
  })

  it('create a resource with the default rule and audit it', async () => {
    const id = await createRoom()
    expect(db.prepare('SELECT "right" FROM resource_acl WHERE resource_id = ?').all(id)).toEqual([
      { right: 'book' },
    ])
    expect(listAuditEntries(db, {})[0]).toMatchObject({
      actor_sub: 'sub-admin',
      action: 'resource.created',
    })
  })

  it('validate the body', async () => {
    expect(
      (await call('admin', 'POST', '/api/admin/resources', { name: '', type: 'boat' })).status,
    ).toBe(400)
  })

  it('refuse write-style and public rules, and accept manage for a group', async () => {
    const id = await createRoom()
    const put = (rules: unknown[]) =>
      call('admin', 'PUT', `/api/admin/resources/${id}/acl`, { rules })
    expect((await put([{ principalType: 'authenticated', right: 'write' }])).status).toBe(400)
    expect((await put([{ principalType: 'public', right: 'read' }])).status).toBe(400)
    const ok = await put([
      { principalType: 'authenticated', right: 'book' },
      { principalType: 'group', principal: 'facility', right: 'manage' },
    ])
    expect(ok.status).toBe(200)
  })

  it('deactivate stops new bookings', async () => {
    const id = await createRoom()
    expect((await call('admin', 'POST', `/api/admin/resources/${id}/deactivate`)).status).toBe(200)
    expect((await call('alice', 'POST', `/api/resources/${id}/bookings`, slotBody())).status).toBe(
      409,
    )
    expect((await call('alice', 'GET', `/api/resources/${id}`)).status).toBe(404)
  })
})

describe('user routes', () => {
  it('list the resources the caller may read, with their right', async () => {
    const id = await createRoom()
    const response = await call('alice', 'GET', '/api/resources')
    expect(await response.json()).toEqual({
      resources: [expect.objectContaining({ id, name: 'Room', right: 'book', active: true })],
    })
  })

  it('book, accept by a manager group, and cancel; the block follows', async () => {
    const id = await createRoom()
    await call('admin', 'PUT', `/api/admin/resources/${id}/acl`, {
      rules: [
        { principalType: 'authenticated', right: 'book' },
        { principalType: 'group', principal: 'facility', right: 'manage' },
      ],
    })
    const created = await call('alice', 'POST', `/api/resources/${id}/bookings`, slotBody())
    expect(created.status).toBe(201)
    const booking = (await created.json()) as { id: number; status: string }
    expect(booking.status).toBe('pending')
    expect(blocks.size).toBe(1)

    const base = `/api/resources/${id}/bookings/${booking.id}`
    expect((await call('bob', 'POST', `${base}/cancel`)).status).toBe(404)
    expect((await call('alice', 'POST', `${base}/accept`)).status).toBe(403)
    expect(blocks.size).toBe(1)

    expect((await call('manager', 'POST', `${base}/accept`)).status).toBe(200)
    const mine = (await (await call('alice', 'GET', `/api/resources/${id}/bookings`)).json()) as {
      bookings: { status: string }[]
    }
    expect(mine.bookings.map((b) => b.status)).toEqual(['approved'])
    expect(await call('bob', 'GET', `/api/resources/${id}/bookings`).then((r) => r.json())).toEqual(
      {
        bookings: [],
      },
    )
    const seen = (await (await call('manager', 'GET', `/api/resources/${id}/bookings`)).json()) as {
      bookings: { requester: unknown; eventUid?: string }[]
    }
    expect(seen.bookings[0]?.requester).toBeDefined()
    expect(seen.bookings[0]?.eventUid).toBeUndefined()

    expect((await call('alice', 'POST', `${base}/cancel`)).status).toBe(200)
    expect(blocks.size).toBe(0)
  })

  it('validate the booking body and answer 404 for an id that is not a number', async () => {
    const id = await createRoom()
    expect(
      (await call('alice', 'POST', `/api/resources/${id}/bookings`, { startAt: 'x' })).status,
    ).toBe(400)
    expect((await call('alice', 'GET', '/api/resources/abc')).status).toBe(404)
  })

  it('store the calendar path of the event as the requester sees it, a share included', async () => {
    const id = await createRoom()
    await call('admin', 'PUT', `/api/admin/resources/${id}/acl`, {
      rules: [{ principalType: 'authenticated', right: 'book' }],
    })
    const owner = db
      .prepare("INSERT INTO users (oidc_sub) VALUES ('sub-owner') RETURNING id")
      .pluck()
      .get() as number
    const shared = db
      .prepare(
        "INSERT INTO calendars (name, kind, owner_id, collection_path) VALUES ('t', 'personal', ?, '/sub-owner/t/') RETURNING id",
      )
      .pluck()
      .get(owner) as number
    const url = `/api/resources/${id}/bookings`

    // A calendar discovery has not seen yet.
    const fresh = await call('alice', 'POST', url, slotBody())
    expect(fresh.status).toBe(201)
    expect(await fresh.json()).toMatchObject({ eventCalendarPath: '/sub-alice/work/' })

    // A share with read access.
    db.prepare(
      "INSERT INTO calendar_acl (calendar_id, principal_type, principal, permission) VALUES (?, 'user', 'sub-alice', 'read')",
    ).run(shared)
    const viaShare = await call('alice', 'POST', url, {
      ...slotBody(1),
      eventCalendarPath: `/caldav/sub-alice/shared-${shared}/`,
    })
    expect(viaShare.status).toBe(201)
    expect(await viaShare.json()).toMatchObject({
      eventCalendarPath: `/sub-alice/shared-${shared}/`,
    })
  })

  it('refuse an event calendar that is missing, foreign or not readable', async () => {
    const id = await createRoom()
    await call('admin', 'PUT', `/api/admin/resources/${id}/acl`, {
      rules: [{ principalType: 'authenticated', right: 'book' }],
    })
    const owner = db
      .prepare("INSERT INTO users (oidc_sub) VALUES ('sub-owner') RETURNING id")
      .pluck()
      .get() as number
    const shared = db
      .prepare(
        "INSERT INTO calendars (name, kind, owner_id, collection_path) VALUES ('t', 'personal', ?, '/sub-owner/t/') RETURNING id",
      )
      .pluck()
      .get(owner) as number
    db.prepare(
      "INSERT INTO calendar_acl (calendar_id, principal_type, principal, permission) VALUES (?, 'user', 'sub-bob', 'free_busy')",
    ).run(shared)
    const post = (n: number, eventCalendarPath: unknown) =>
      call('bob', 'POST', `/api/resources/${id}/bookings`, {
        ...slotBody(n),
        eventCalendarPath,
      })

    expect((await post(0, undefined)).status).toBe(400)
    expect((await post(1, null)).status).toBe(400)
    expect((await post(2, '/caldav/sub-bob/')).status).toBe(400)
    expect((await post(3, '/caldav/sub-alice/work/')).status).toBe(400)
    const hidden = await post(4, `/caldav/sub-bob/shared-${shared}/`)
    expect(hidden.status).toBe(403)
    expect(await hidden.json()).toMatchObject({ data: { code: 'calendar_not_readable' } })
    expect((await post(5, '/caldav/sub-bob/shared-9999/')).status).toBe(403)
    expect(db.prepare('SELECT COUNT(*) AS n FROM calendar_bookings').get()).toEqual({ n: 0 })
  })

  it('let a manager cancel the booking of someone else only while the setting allows it', async () => {
    const id = await createRoom()
    await call('admin', 'PUT', `/api/admin/resources/${id}/acl`, {
      rules: [
        { principalType: 'authenticated', right: 'book' },
        { principalType: 'group', principal: 'facility', right: 'manage' },
      ],
    })
    const first = (await (
      await call('alice', 'POST', `/api/resources/${id}/bookings`, slotBody())
    ).json()) as { id: number }
    const second = (await (
      await call('alice', 'POST', `/api/resources/${id}/bookings`, slotBody(2))
    ).json()) as { id: number }
    settings.managerCancel = false
    expect(
      (await call('manager', 'POST', `/api/resources/${id}/bookings/${first.id}/cancel`)).status,
    ).toBe(403)
    expect(
      (await call('alice', 'POST', `/api/resources/${id}/bookings/${first.id}/cancel`)).status,
    ).toBe(200)
    settings.managerCancel = true
    expect(
      (await call('manager', 'POST', `/api/resources/${id}/bookings/${second.id}/cancel`)).status,
    ).toBe(200)
  })

  it('refuse a booking longer than NUXT_LIMITS_BOOKING_MAX_HOURS', async () => {
    const id = await createRoom()
    await call('admin', 'PUT', `/api/admin/resources/${id}/acl`, {
      rules: [{ principalType: 'authenticated', right: 'book' }],
    })
    const body = slotBody()
    const long = {
      ...body,
      endAt: new Date(Date.parse(body.startAt) + 30 * 3_600_000).toISOString(),
    }
    const refused = await call('alice', 'POST', `/api/resources/${id}/bookings`, long)
    expect(refused.status).toBe(400)
    expect(await refused.text()).toContain('too_long')
    vi.stubEnv('NUXT_LIMITS_BOOKING_MAX_HOURS', '48')
    resetConfiguredLimits()
    expect((await call('alice', 'POST', `/api/resources/${id}/bookings`, long)).status).toBe(201)
  })

  it('need a signed-in caller', async () => {
    const response = await handle(new Request('http://localhost/api/resources'))
    expect(response.status).toBe(401)
  })
})

describe('group rules', () => {
  const approval = (who: string, id: number) =>
    call(who, 'PUT', `/api/resources/${id}/approval`, { requiresApproval: false })
  const rule = (id: number, principal: string) =>
    call('admin', 'PUT', `/api/admin/resources/${id}/acl`, {
      rules: [{ principalType: 'group', principal, right: 'manage' }],
    })

  it('count the stored members of a group of the Groups page', async () => {
    const id = await createRoom()
    replaceGroupMembers(db, insertCustomGroup(db, 'desk').id, ['sub-alice'])
    await rule(id, 'desk')
    expect((await approval('alice', id)).status).toBe(200)
    expect((await approval('bob', id)).status).toBe(404)
  })

  it('follow the stored members of a known group, not a provider group of the same name', async () => {
    const id = await createRoom()
    replaceGroupMembers(db, insertCustomGroup(db, 'facility').id, ['sub-alice'])
    await rule(id, 'facility')
    expect((await approval('alice', id)).status).toBe(200)
    expect((await approval('manager', id)).status).toBe(404)
  })

  it('give the group of everyone to whoever is signed in', async () => {
    const id = await createRoom()
    await rule(id, 'web_calendar_users')
    expect((await approval('bob', id)).status).toBe(200)
  })

  it('ignore the case of a provider group when the app knows the name', async () => {
    const id = await createRoom()
    // The app's group is `Facility`; the rule and the provider's group are `facility`.
    replaceGroupMembers(db, insertCustomGroup(db, 'Facility').id, ['sub-alice'])
    await rule(id, 'facility')
    expect((await approval('manager', id)).status).toBe(404)
  })

  it('still take a provider group that the app does not know', async () => {
    const id = await createRoom()
    await rule(id, 'facility')
    expect((await approval('manager', id)).status).toBe(200)
  })
})

describe('moving a booking with its event', () => {
  async function managedRoom(): Promise<number> {
    const id = await createRoom()
    await call('admin', 'PUT', `/api/admin/resources/${id}/acl`, {
      rules: [
        { principalType: 'authenticated', right: 'book' },
        { principalType: 'group', principal: 'facility', right: 'manage' },
      ],
    })
    return id
  }
  const slotOf = (offsetHours: number) => {
    const { startAt, endAt } = slotBody(offsetHours)
    return { startAt, endAt }
  }
  async function book(who: string, id: number, offsetHours = 0) {
    const body = { ...slotBody(offsetHours), eventCalendarPath: `/caldav/sub-${who}/work/` }
    const response = await call(who, 'POST', `/api/resources/${id}/bookings`, body)
    expect(response.status).toBe(201)
    return (await response.json()) as { id: number; status: string }
  }

  it('puts an approved booking at the new time, pending again, for the booker only', async () => {
    const id = await managedRoom()
    const booking = await book('alice', id)
    const base = `/api/resources/${id}/bookings/${booking.id}`
    expect((await call('manager', 'POST', `${base}/accept`)).status).toBe(200)
    const move = (who: string, body: unknown) => call(who, 'POST', `${base}/move`, body)

    expect((await move('bob', slotOf(2))).status).toBe(404)
    // A manager decides on a booking; moving it is the booker's, with the event.
    expect((await move('manager', slotOf(2))).status).toBe(403)
    expect((await move('alice', { startAt: 'tomorrow' })).status).toBe(400)
    const back = { startAt: slotOf(2).endAt, endAt: slotOf(2).startAt }
    expect((await move('alice', back)).status).toBe(400)
    const past = { startAt: '2020-01-01T10:00:00Z', endAt: '2020-01-01T11:00:00Z' }
    expect((await move('alice', past)).status).toBe(400)

    const same = await move('alice', slotOf(0))
    expect(same.status).toBe(200)
    expect(await same.json()).toMatchObject({ moved: false, booking: { status: 'approved' } })

    const moved = await move('alice', slotOf(2))
    expect(moved.status).toBe(200)
    expect(await moved.json()).toMatchObject({
      moved: true,
      booking: { id: booking.id, status: 'pending', decidedAt: null, ...slotOf(2) },
    })
    // The block follows: one, at the new time, tentative while it waits.
    expect(blocks.size).toBe(1)
    const block = [...blocks.values()][0]!
    expect(block).toContain(`DTSTART:${slotOf(2).startAt.replace(/[-:]/g, '').slice(0, 15)}Z`)
    expect(block).toContain('STATUS:TENTATIVE')
    const entry = listAuditEntries(db).find((item) => item.action === 'resource_booking.moved')
    expect(entry?.actor_sub).toBe('sub-alice')
    expect(JSON.parse(entry?.details ?? '{}')).toMatchObject({
      bookingId: booking.id,
      from: { ...slotOf(0), status: 'approved' },
      to: slotOf(2),
    })

    // A cancelled booking stays where it was.
    expect((await call('alice', 'POST', `${base}/cancel`)).status).toBe(200)
    expect((await move('alice', slotOf(4))).status).toBe(409)
  })

  it('without approval, takes a free new time at once and waits when it is taken', async () => {
    const id = await managedRoom()
    await call('manager', 'PUT', `/api/resources/${id}/approval`, { requiresApproval: false })
    const mine = await book('alice', id)
    expect(mine.status).toBe('approved')
    const theirs = await book('bob', id, 4)
    expect(theirs.status).toBe('approved')
    const base = `/api/resources/${id}/bookings/${mine.id}`

    const free = await call('alice', 'POST', `${base}/move`, slotOf(2))
    expect(await free.json()).toMatchObject({ moved: true, booking: { status: 'approved' } })
    const taken = await call('alice', 'POST', `${base}/move`, slotOf(4))
    expect(await taken.json()).toMatchObject({ moved: true, booking: { status: 'pending' } })
  })

  it('checks the limits of the new time, as for a new booking', async () => {
    const id = await managedRoom()
    const booking = await book('alice', id)
    vi.stubEnv('NUXT_LIMITS_BOOKING_MAX_HOURS', '2')
    resetConfiguredLimits()
    const start = slotOf(2).startAt
    const long = {
      startAt: start,
      endAt: new Date(Date.parse(start) + 3 * 3_600_000).toISOString(),
    }
    const answer = await call(
      'alice',
      'POST',
      `/api/resources/${id}/bookings/${booking.id}/move`,
      long,
    )
    expect(answer.status).toBe(400)
    expect(await answer.text()).toContain('too_long')
  })
})

describe('the approval switch', () => {
  async function managedRoom(): Promise<number> {
    const id = await createRoom()
    await call('admin', 'PUT', `/api/admin/resources/${id}/acl`, {
      rules: [
        { principalType: 'authenticated', right: 'book' },
        { principalType: 'group', principal: 'facility', right: 'manage' },
      ],
    })
    return id
  }

  it('is for managers only: 404 without a right, 403 for a booker, and validates the body', async () => {
    const id = await managedRoom()
    const put = (who: string, body: unknown, at = id) =>
      call(who, 'PUT', `/api/resources/${at}/approval`, body)
    expect((await put('alice', { requiresApproval: false })).status).toBe(403)
    expect((await put('manager', { requiresApproval: false }, 99_999)).status).toBe(404)
    expect((await put('manager', { requiresApproval: 'no' })).status).toBe(400)
    expect((await put('manager', {})).status).toBe(400)
    await call('admin', 'PUT', `/api/admin/resources/${id}/acl`, {
      rules: [{ principalType: 'group', principal: 'facility', right: 'manage' }],
    })
    expect((await put('alice', { requiresApproval: false })).status).toBe(404)
  })

  it('switched off by a manager, approves the free waiting booking and then books at once', async () => {
    const id = await managedRoom()
    const waiting = (await (
      await call('alice', 'POST', `/api/resources/${id}/bookings`, slotBody())
    ).json()) as { id: number; status: string }
    expect(waiting.status).toBe('pending')
    const response = await call('manager', 'PUT', `/api/resources/${id}/approval`, {
      requiresApproval: false,
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      resource: { id, requiresApproval: false, right: 'manage' },
      approved: [{ id: waiting.id, status: 'approved' }],
    })
    const listed = (await (await call('alice', 'GET', '/api/resources')).json()) as {
      resources: { requiresApproval: boolean }[]
    }
    expect(listed.resources[0]?.requiresApproval).toBe(false)
    const next = (await (
      await call('alice', 'POST', `/api/resources/${id}/bookings`, slotBody(3))
    ).json()) as { status: string }
    expect(next.status).toBe('approved')
  })

  it('can be set by an admin when creating or editing a resource', async () => {
    const created = await call('admin', 'POST', '/api/admin/resources', {
      name: 'Van',
      type: 'car',
      requiresApproval: false,
    })
    expect(await created.json()).toMatchObject({ requiresApproval: false })
    const id = await createRoom()
    const waiting = (await (
      await call('alice', 'POST', `/api/resources/${id}/bookings`, slotBody())
    ).json()) as { id: number }
    const edited = await call('admin', 'PUT', `/api/admin/resources/${id}`, {
      requiresApproval: false,
    })
    expect(await edited.json()).toMatchObject({ requiresApproval: false })
    const row = db.prepare('SELECT status FROM calendar_bookings WHERE id = ?').get(waiting.id)
    expect(row).toEqual({ status: 'approved' })
    expect(
      (await call('admin', 'PUT', `/api/admin/resources/${id}`, { requiresApproval: 1 })).status,
    ).toBe(400)
  })

  it('lets a manager give an approved time to a later request, and validates the body', async () => {
    const id = await managedRoom()
    // Both are alice's events (the slot body names her calendar); the second one is later made.
    const post = async (eventUid: string) =>
      (await (
        await call('alice', 'POST', `/api/resources/${id}/bookings`, { ...slotBody(), eventUid })
      ).json()) as { id: number; status: string }
    const held = await post('uid-held')
    await call('manager', 'POST', `/api/resources/${id}/bookings/${held.id}/accept`)
    const wanted = await post('uid-wanted')
    expect(wanted.status).toBe('pending')
    const accept = (body?: unknown) =>
      call('manager', 'POST', `/api/resources/${id}/bookings/${wanted.id}/accept`, body)
    expect((await accept()).status).toBe(409)
    expect((await accept({ replace: 'yes' })).status).toBe(400)
    const replaced = await accept({ replace: true })
    expect(replaced.status).toBe(200)
    expect(await replaced.json()).toMatchObject({
      booking: { id: wanted.id, status: 'approved' },
      cancelled: [{ id: held.id, status: 'cancelled' }],
    })
  })
})

import { expect, test, type Page } from '@playwright/test'
import Database from 'better-sqlite3'
import { APP_ORIGIN, openSignedIn } from './session'

// Resources in the app with the real stack (design §5). A group of the Groups page manages a
// resource: bob counts in it as a stored member, not through Kanidm's groups claim (until 0.8.1 only
// the claim counted, so he got nothing). And a booking's entry on the resource names its event's
// title and description and who booked it even while the event's own calendar is switched off: the
// browser reads that calendar only for them. The edit form shows the booking's status as the server
// has it (the marks on the event are written once, at booking time), and cancels it. A booking
// moves with its event, pending again.
test.describe.configure({ mode: 'serial' })

const STAMP = Date.now()
const ROOM = `E2E room ${STAMP}`
const GROUP = `e2e-desk-${STAMP}`
const CALENDAR = `E2E hidden ${STAMP}`
const COLLECTION = `e2e-hidden-${STAMP}`
const UID = `e2e-hidden-event-${STAMP}`
const DB_PATH = '/tmp/e2e-live.db'

let alice: Page
let bob: Page
let aliceBearer = ''
let bobBearer = ''
let resourceId = 0
let groupId = 0
let bookingId = 0
let secondBookingId = 0
let thirdBookingId = 0

function userOf(username: 'alice' | 'bob'): { sub: string; shown: string } {
  const db = new Database(DB_PATH, { readonly: true, fileMustExist: true })
  try {
    const row = db
      .prepare('SELECT oidc_sub, name, username FROM users WHERE username = ?')
      .get(username) as { oidc_sub: string; name: string | null; username: string } | undefined
    if (!row) throw new Error(`${username} has not signed in`)
    return { sub: row.oidc_sub, shown: row.name?.trim() || row.username }
  } finally {
    db.close()
  }
}

/** The bearer token the app sends for this page's user. */
async function bearerOf(page: Page): Promise<string> {
  const request = page.waitForRequest(
    (candidate) => candidate.url().includes('/api/') && !!candidate.headers()['authorization'],
  )
  await page.goto('/')
  return (await request).headers()['authorization']!
}

function api(page: Page, bearer: string, method: string, path: string, data?: unknown) {
  return page.request.fetch(`${APP_ORIGIN}${path}`, {
    method,
    headers: { authorization: bearer },
    ...(data === undefined ? {} : { data }),
  })
}

/** What a calendar app sends: the gateway, with alice's own token. */
function dav(method: string, path: string, body = '', type = 'application/xml; charset=utf-8') {
  return alice.request.fetch(`${APP_ORIGIN}/caldav/${userOf('alice').sub}/${path}`, {
    method,
    headers: { authorization: aliceBearer, depth: '0', 'content-type': type },
    data: body,
  })
}

/** Tomorrow in UTC, and an instant of it as iCalendar wants it. */
const day = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
const at = (hour: string) => `${day.replace(/-/g, '')}T${hour}0000Z`

test.beforeAll(async ({ browser }) => {
  alice = (await openSignedIn(browser, 'alice')).page
  bob = (await openSignedIn(browser, 'bob')).page
  aliceBearer = await bearerOf(alice)
  bobBearer = await bearerOf(bob)
  const made = await api(alice, aliceBearer, 'POST', '/api/admin/resources', {
    name: ROOM,
    type: 'room',
  })
  expect(made.status()).toBe(201)
  resourceId = ((await made.json()) as { id: number }).id
  const group = await api(alice, aliceBearer, 'POST', '/api/groups', { name: GROUP })
  expect(group.status()).toBe(201)
  groupId = ((await group.json()) as { group: { id: number } }).group.id
  const rules = await api(alice, aliceBearer, 'PUT', `/api/admin/resources/${resourceId}/acl`, {
    rules: [
      { principalType: 'user', principal: userOf('alice').sub, right: 'book' },
      { principalType: 'group', principal: GROUP, right: 'manage' },
    ],
  })
  expect(rules.status()).toBe(200)
})

test.afterAll(async () => {
  for (const id of [bookingId, secondBookingId, thirdBookingId].filter(Boolean)) {
    await api(alice, aliceBearer, 'POST', `/api/resources/${resourceId}/bookings/${id}/cancel`)
  }
  await dav('DELETE', `${COLLECTION}/`)
  await api(
    alice,
    aliceBearer,
    'DELETE',
    `/api/calendar-prefs?ref=${encodeURIComponent(`dav:/caldav/${userOf('alice').sub}/${COLLECTION}/`)}`,
  )
  await api(alice, aliceBearer, 'DELETE', `/api/calendar-prefs?ref=res:${resourceId}`)
  // Deleting the group takes its rules with it; the resource, with a booking, is deactivated.
  if (groupId) await api(alice, aliceBearer, 'DELETE', `/api/groups/${groupId}`)
  if (resourceId) {
    await api(alice, aliceBearer, 'POST', `/api/admin/resources/${resourceId}/deactivate`)
  }
  await alice.context().close()
  await bob.context().close()
})

test('a stored member of an app group manages a resource the group may manage', async () => {
  const resource = () => api(bob, bobBearer, 'GET', `/api/resources/${resourceId}`)
  // Not yet a member: the resource does not exist for him.
  expect((await resource()).status()).toBe(404)

  const members = await api(alice, aliceBearer, 'PUT', `/api/groups/${groupId}/members`, {
    members: [userOf('bob').sub],
  })
  expect(members.status()).toBe(200)
  const seen = await resource()
  expect(seen.status()).toBe(200)
  expect(await seen.json()).toMatchObject({ right: 'manage' })
  const approval = await api(bob, bobBearer, 'PUT', `/api/resources/${resourceId}/approval`, {
    requiresApproval: false,
  })
  expect(approval.status()).toBe(200)
})

test("a booking shows its event's title, description and booker while that calendar is off", async () => {
  expect(
    (
      await dav(
        'MKCALENDAR',
        `${COLLECTION}/`,
        `<?xml version="1.0"?><C:mkcalendar xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><D:set><D:prop><D:displayname>${CALENDAR}</D:displayname></D:prop></D:set></C:mkcalendar>`,
      )
    ).status(),
  ).toBe(201)
  const event = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//e2e//EN',
    'BEGIN:VEVENT',
    `UID:${UID}`,
    `DTSTAMP:${at('08')}`,
    `DTSTART:${at('10')}`,
    `DTEND:${at('11')}`,
    'SUMMARY:Customer visit',
    'DESCRIPTION:Bring the samples',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
  const put = await dav('PUT', `${COLLECTION}/${UID}.ics`, event, 'text/calendar; charset=utf-8')
  expect(put.status()).toBe(201)
  const booked = await api(alice, aliceBearer, 'POST', `/api/resources/${resourceId}/bookings`, {
    startAt: `${day}T10:00:00.000Z`,
    endAt: `${day}T11:00:00.000Z`,
    eventCalendarPath: `/caldav/${userOf('alice').sub}/${COLLECTION}/`,
    eventUid: UID,
  })
  expect(booked.status()).toBe(201)
  bookingId = ((await booked.json()) as { id: number }).id

  await alice.goto('/')
  await expect(alice.locator('[data-calendar-main]')).toBeVisible()
  await alice
    .getByRole('group', { name: 'View type' })
    .getByRole('button', { name: 'Week' })
    .click()
  // Tomorrow is in next week when today is a Sunday (the week starts on Monday in en-GB).
  if (new Date().getDay() === 0) await alice.getByRole('button', { name: 'Next week' }).click()
  const sidebar = alice.getByRole('complementary', { name: 'Views and calendars' })
  const own = sidebar.getByRole('switch', { name: CALENDAR })
  await expect(own).toBeChecked()
  await own.click()
  await expect(own).not.toBeChecked()
  const room = sidebar.getByRole('switch', { name: ROOM })
  if (!(await room.isChecked())) await room.click()
  await expect(room).toBeChecked()

  // The room's entry, the only one with the title now that alice's calendar is off.
  const entry = alice.locator('[data-calendar-main] .app-evt', { hasText: 'Customer visit' })
  await expect(entry).toHaveCount(1)
  const organizer = entry.locator('.app-evt-organizer')
  await expect(organizer).toBeVisible()
  await expect(organizer).toHaveText(userOf('alice').shown)
  await expect(entry).toContainText(`organized by ${userOf('alice').shown}`)
  // The sheet has the event's description, and the booker as its organizer.
  await entry.click()
  const sheet = alice.getByRole('dialog', { name: 'Customer visit' })
  await expect(sheet).toContainText('Bring the samples')
  await expect(sheet).toContainText(userOf('alice').shown)
  await expect(sheet).not.toContainText('Booked by')
})

test("the edit form shows the server's status of the booking, and cancels it", async () => {
  // Bookings of the room wait for approval again; alice books it for a second event and marks the
  // event as the app does (pending), then bob approves: the marks still say pending.
  const approval = await api(bob, bobBearer, 'PUT', `/api/resources/${resourceId}/approval`, {
    requiresApproval: true,
  })
  expect(approval.status()).toBe(200)
  const uid = `${UID}-second`
  const lines = (marks: string[]) =>
    [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//e2e//EN',
      'BEGIN:VEVENT',
      `UID:${uid}`,
      `DTSTAMP:${at('08')}`,
      `DTSTART:${at('13')}`,
      `DTEND:${at('14')}`,
      'SUMMARY:Planning call',
      ...marks,
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ].join('\r\n')
  const ics = 'text/calendar; charset=utf-8'
  expect((await dav('PUT', `${COLLECTION}/${uid}.ics`, lines([]), ics)).status()).toBe(201)
  const booked = await api(alice, aliceBearer, 'POST', `/api/resources/${resourceId}/bookings`, {
    startAt: `${day}T13:00:00.000Z`,
    endAt: `${day}T14:00:00.000Z`,
    eventCalendarPath: `/caldav/${userOf('alice').sub}/${COLLECTION}/`,
    eventUid: uid,
  })
  expect(booked.status()).toBe(201)
  const answer = (await booked.json()) as { id: number; status: string }
  expect(answer.status).toBe('pending')
  secondBookingId = answer.id
  const marked = lines([
    `X-WEB-CALENDAR-RESOURCE:res:${resourceId}`,
    `X-WEB-CALENDAR-BOOKING:${secondBookingId}`,
    'X-WEB-CALENDAR-BOOKING-STATUS:pending',
  ])
  expect((await dav('PUT', `${COLLECTION}/${uid}.ics`, marked, ics)).status()).toBeLessThan(300)
  const accepted = await api(
    bob,
    bobBearer,
    'POST',
    `/api/resources/${resourceId}/bookings/${secondBookingId}/accept`,
  )
  expect(accepted.status()).toBe(200)

  await alice.reload()
  await expect(alice.locator('[data-calendar-main]')).toBeVisible()
  const sidebar = alice.getByRole('complementary', { name: 'Views and calendars' })
  const own = sidebar.getByRole('switch', { name: CALENDAR })
  if (!(await own.isChecked())) await own.click()
  await expect(own).toBeChecked()
  const room = sidebar.getByRole('switch', { name: ROOM })
  if (await room.isChecked()) await room.click()
  await expect(room).not.toBeChecked()

  await alice.locator('[data-calendar-main] .app-evt', { hasText: 'Planning call' }).first().click()
  const sheet = alice.getByRole('dialog', { name: 'Planning call' })
  await sheet.getByRole('button', { name: 'Edit' }).click()
  const form = alice.getByRole('dialog', { name: 'Edit event' })
  const booked2 = form.locator('[data-booked-resources]')
  await expect(booked2).toContainText(ROOM)
  await expect(booked2.locator('[data-booking-status]')).toHaveText('(approved)')

  const cancel = form.getByRole('button', { name: `Cancel booking of ${ROOM}` })
  await cancel.click()
  await expect(booked2.locator('[data-booking-status]')).toHaveText('(cancelled)')
  await expect(cancel).toBeHidden()
  await expect(alice.getByText(`Booking of ${ROOM} cancelled.`, { exact: true })).toBeVisible()
  // The room may be booked again, and the event's marks say cancelled.
  await expect(form.getByRole('combobox', { name: 'Add a resource' })).toBeVisible()
  const stored = await dav('GET', `${COLLECTION}/${uid}.ics`)
  expect(await stored.text()).toContain('X-WEB-CALENDAR-BOOKING-STATUS:cancelled')
  const row = await api(alice, aliceBearer, 'GET', `/api/resources/${resourceId}/bookings`)
  const listed = ((await row.json()) as { bookings: { id: number; status: string }[] }).bookings
  expect(listed.find((item) => item.id === secondBookingId)?.status).toBe('cancelled')

  // A save after the cancellation still works (the form writes on the event as it is now).
  await form.getByLabel('Title').fill('Planning call, moved online')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form).toBeHidden()
  await expect(
    alice.locator('[data-calendar-main] .app-evt', { hasText: 'Planning call, moved online' }),
  ).not.toHaveCount(0)
})

test('a booked event dragged to another time takes its booking along, pending again', async () => {
  const uid = `${UID}-third`
  const ics = 'text/calendar; charset=utf-8'
  const lines = (marks: string[]) =>
    [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//e2e//EN',
      'BEGIN:VEVENT',
      `UID:${uid}`,
      `DTSTAMP:${at('08')}`,
      `DTSTART:${at('15')}`,
      `DTEND:${at('16')}`,
      'SUMMARY:Site visit',
      ...marks,
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ].join('\r\n')
  expect((await dav('PUT', `${COLLECTION}/${uid}.ics`, lines([]), ics)).status()).toBe(201)
  const booked = await api(alice, aliceBearer, 'POST', `/api/resources/${resourceId}/bookings`, {
    startAt: `${day}T15:00:00.000Z`,
    endAt: `${day}T16:00:00.000Z`,
    eventCalendarPath: `/caldav/${userOf('alice').sub}/${COLLECTION}/`,
    eventUid: uid,
  })
  expect(booked.status()).toBe(201)
  const id = ((await booked.json()) as { id: number }).id
  thirdBookingId = id
  const marked = lines([
    `X-WEB-CALENDAR-RESOURCE:res:${resourceId}`,
    `X-WEB-CALENDAR-BOOKING:${id}`,
    'X-WEB-CALENDAR-BOOKING-STATUS:pending',
  ])
  expect((await dav('PUT', `${COLLECTION}/${uid}.ics`, marked, ics)).status()).toBeLessThan(300)
  const base = `/api/resources/${resourceId}/bookings/${id}`
  expect((await api(bob, bobBearer, 'POST', `${base}/accept`)).status()).toBe(200)

  await alice.setViewportSize({ width: 1280, height: 1200 })
  await alice.reload()
  await expect(alice.locator('[data-calendar-main]')).toBeVisible()
  if (new Date().getDay() === 0) await alice.getByRole('button', { name: 'Next week' }).click()
  const sidebar = alice.getByRole('complementary', { name: 'Views and calendars' })
  const own = sidebar.getByRole('switch', { name: CALENDAR })
  if (!(await own.isChecked())) await own.click()
  await expect(own).toBeChecked()

  // One hour later: two slots of 32 px.
  const entry = alice.locator('[data-calendar-main] .app-evt', { hasText: 'Site visit' }).first()
  await entry.scrollIntoViewIfNeeded()
  const box = (await entry.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + 10
  await alice.mouse.move(x, y)
  await alice.mouse.down()
  await alice.mouse.move(x, y + 32, { steps: 5 })
  await alice.mouse.move(x, y + 64, { steps: 5 })
  await alice.mouse.up()

  await expect(
    alice.getByText(`${ROOM} moved with the event and waits for approval.`, { exact: false }),
  ).not.toHaveCount(0)
  const listed = await api(alice, aliceBearer, 'GET', `/api/resources/${resourceId}/bookings`)
  const row = (
    (await listed.json()) as {
      bookings: { id: number; status: string; startAt: string; endAt: string }[]
    }
  ).bookings.find((item) => item.id === id)
  expect(row).toMatchObject({
    status: 'pending',
    startAt: `${day}T16:00:00.000Z`,
    endAt: `${day}T17:00:00.000Z`,
  })
  const stored = await (await dav('GET', `${COLLECTION}/${uid}.ics`)).text()
  expect(stored).toContain('X-WEB-CALENDAR-BOOKING-STATUS:pending')
  expect(stored).toContain(`DTSTART:${at('16')}`)
})

test("a resource's calendar stays switched on after a reload", async () => {
  const room = () =>
    alice
      .getByRole('complementary', { name: 'Views and calendars' })
      .getByRole('switch', { name: ROOM })
  await alice.reload()
  if (await room().isChecked()) {
    await room().click()
    await expect(room()).not.toBeChecked()
    await alice.waitForResponse((r) => r.url().includes('/api/calendar-prefs') && r.ok())
  }
  const saved = alice.waitForResponse(
    (r) => r.url().includes('/api/calendar-prefs') && r.request().method() === 'PUT' && r.ok(),
  )
  await room().click()
  await saved
  await alice.reload()
  await expect(room()).toBeChecked()
  // Its bookings show again without switching it on: the dragged one waits at its new time.
  await expect(
    alice.locator('[data-calendar-main] .app-evt-tentative', { hasText: 'Site visit' }),
  ).not.toHaveCount(0)
})

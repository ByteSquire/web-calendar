import { expect, test, type Browser, type Page } from '@playwright/test'
import Database from 'better-sqlite3'
import { scan } from '../axe-scan'
import { toast } from '../helpers'
import { APP_ORIGIN, newAppContext, openSignedIn } from './session'

// View links with the real stack (design §8 "View links"): alice groups two of her calendars in a
// view, chooses "Create link" in the view's menu, which opens the link dialog of Settings with the
// view chosen, and makes a "Can view" link. A visitor without an account opens it and sees both
// calendars, each with its name and a switch that hides it; the link follows the view when alice
// changes it, and stops when she deletes the view. The calendars are put into Radicale directly (it
// trusts X-Remote-User on this test network) and removed at the end; a run that fails half-way
// leaves "E2E view link <number> …" calendars behind.
test.describe.configure({ mode: 'serial' })

const STAMP = Date.now()
const RADICALE = 'http://radicale:5232'
const DB_PATH = '/tmp/e2e-live.db'
const PASSWORD = `view link password ${STAMP}`
const VIEW = `E2E view ${STAMP}`
const CALENDARS = [
  { collection: `e2e-view-a-${STAMP}`, name: `E2E view link ${STAMP} one`, title: 'Morning run' },
  {
    collection: `e2e-view-b-${STAMP}`,
    name: `E2E view link ${STAMP} two`,
    title: 'Choir practice',
  },
] as const

let alice: Page
let aliceProblems: string[] = []
let visitor: Page
let bearer = ''
let viewId = 0
let address = ''

function aliceSub(): string {
  const db = new Database(DB_PATH, { readonly: true, fileMustExist: true })
  try {
    const row = db.prepare('SELECT oidc_sub FROM users WHERE username = ?').get('alice') as
      { oidc_sub: string } | undefined
    if (!row) throw new Error('alice has not signed in')
    return row.oidc_sub
  } finally {
    db.close()
  }
}

async function radicale(method: string, path: string, body: string, type: string) {
  const sub = aliceSub()
  const response = await fetch(`${RADICALE}/${encodeURIComponent(sub)}/${path}`, {
    method,
    headers: { 'X-Remote-User': sub, 'Content-Type': type },
    body,
  })
  return response.status
}

/** Today at `hour` in Berlin, as a floating iCalendar time with its zone. */
function todayAt(hour: number): string {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date())
  return `${date.replace(/-/g, '')}T${String(hour).padStart(2, '0')}0000`
}

async function bearerOf(page: Page): Promise<string> {
  const request = page.waitForRequest(
    (candidate) => candidate.url().includes('/api/') && !!candidate.headers()['authorization'],
  )
  await page.goto('/')
  return (await request).headers()['authorization']!
}

async function api(method: string, path: string, data?: unknown) {
  const response = await alice.request.fetch(`${APP_ORIGIN}${path}`, {
    method,
    headers: { authorization: bearer, 'content-type': 'application/json' },
    ...(data === undefined ? {} : { data }),
  })
  return { status: response.status(), body: (await response.json().catch(() => null)) as unknown }
}

const refOf = (collection: string) => `dav:/caldav/${encodeURIComponent(aliceSub())}/${collection}/`

async function openVisitor(browser: Browser): Promise<void> {
  const context = await newAppContext(browser)
  visitor = await context.newPage()
}

test.beforeAll(async ({ browser }) => {
  const session = await openSignedIn(browser, 'alice')
  alice = session.page
  aliceProblems = session.problems
  for (const [index, calendar] of CALENDARS.entries()) {
    expect(
      await radicale(
        'MKCALENDAR',
        `${calendar.collection}/`,
        `<?xml version="1.0"?><C:mkcalendar xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><D:set><D:prop><D:displayname>${calendar.name}</D:displayname></D:prop></D:set></C:mkcalendar>`,
        'application/xml',
      ),
    ).toBe(201)
    expect(
      await radicale(
        'PUT',
        `${calendar.collection}/event.ics`,
        [
          'BEGIN:VCALENDAR',
          'VERSION:2.0',
          'PRODID:-//e2e//EN',
          'BEGIN:VEVENT',
          `UID:view-link-${index}-${STAMP}`,
          'DTSTAMP:20261101T080000Z',
          `DTSTART;TZID=Europe/Berlin:${todayAt(9 + index * 3)}`,
          `DTEND;TZID=Europe/Berlin:${todayAt(10 + index * 3)}`,
          `SUMMARY:${calendar.title}`,
          'END:VEVENT',
          'END:VCALENDAR',
          '',
        ].join('\r\n'),
        'text/calendar; charset=utf-8',
      ),
    ).toBe(201)
  }
  bearer = await bearerOf(alice)
  const made = await api('POST', '/api/views', {
    name: VIEW,
    icon: 'calendar',
    calendars: CALENDARS.map((calendar) => ({ ref: refOf(calendar.collection), color: null })),
  })
  expect(made.status).toBe(201)
  viewId = (made.body as { id: number }).id
})

test.afterAll(async () => {
  if (viewId) await api('DELETE', `/api/views/${viewId}`)
  for (const calendar of CALENDARS) {
    const href = `/caldav/${aliceSub()}/${calendar.collection}/`
    const deleted = await api('DELETE', `/api/me/calendars?href=${encodeURIComponent(href)}`)
    if (deleted.status !== 200) {
      await fetch(`${RADICALE}/${encodeURIComponent(aliceSub())}/${calendar.collection}/`, {
        method: 'DELETE',
        headers: { 'X-Remote-User': aliceSub() },
      })
    }
  }
  await alice.context().close()
  await visitor?.context().close()
})

test('alice makes a link from the view’s menu, in the dialog of Settings with the view chosen', async () => {
  await alice.goto('/')
  const item = alice.locator('li').filter({ has: alice.getByRole('button', { name: VIEW }) })
  await item.getByRole('button', { name: `Actions for view ${VIEW}` }).click()
  await alice.getByRole('menuitem', { name: 'Create link', exact: true }).click()
  await expect(alice).toHaveURL(/\/settings/)
  const form = alice.getByRole('dialog', { name: 'New link' })
  await expect(form.getByRole('combobox', { name: /^Calendar or view/ })).toContainText(VIEW)
  await expect(form).toContainText('The link shows the calendars of the view')
  await form.getByRole('textbox', { name: /^Password/ }).fill(PASSWORD)
  await form.getByRole('button', { name: 'Create link' }).click()
  const details = alice.getByRole('dialog', { name: VIEW, exact: true })
  const field = details.getByRole('textbox', { name: `Address of ${VIEW}` })
  await expect(field).toBeVisible()
  address = await field.inputValue()
  expect(address).toMatch(new RegExp(`^${APP_ORIGIN}/link/[A-Za-z0-9_-]{43}$`))
  await expect(toast(alice, `Link “${VIEW}” created.`)).toBeVisible()
  // the choice left the address: a reload does not open the dialog again
  expect(new URL(alice.url()).searchParams.has('linkView')).toBe(false)
  await details.getByRole('button', { name: 'Done' }).click()
  await expect(alice.locator('[data-calendar-link]').filter({ hasText: VIEW })).toContainText(
    `View ${VIEW}`,
  )
})

test('a visitor sees both calendars of the view, and can hide one', async ({ browser }) => {
  await openVisitor(browser)
  await visitor.goto(address)
  await visitor.getByRole('textbox', { name: /^Password/ }).fill(PASSWORD)
  await visitor.getByRole('button', { name: 'Open calendar' }).click()
  const main = visitor.locator('[data-calendar-main]')
  await expect(main).toBeVisible()
  await visitor.getByRole('button', { name: 'Day', exact: true }).click()
  await expect(main).toContainText(CALENDARS[0].title)
  await expect(main).toContainText(CALENDARS[1].title)
  const switches = visitor.locator('[data-link-calendars]')
  const second = switches.getByRole('switch', { name: CALENDARS[1].name })
  await expect(second).toBeChecked()
  await second.click()
  await expect(second).not.toBeChecked()
  await expect(main).not.toContainText(CALENDARS[1].title)
  await expect(main).toContainText(CALENDARS[0].title)
  expect(await scan(visitor)).toEqual([])
})

test('the link follows the view, and stops when the view is deleted', async () => {
  const changed = await api('PUT', `/api/views/${viewId}`, {
    name: VIEW,
    icon: 'calendar',
    calendars: [{ ref: refOf(CALENDARS[1].collection), color: null }],
  })
  expect(changed.status).toBe(200)
  await visitor.reload()
  const main = visitor.locator('[data-calendar-main]')
  await visitor.getByRole('button', { name: 'Day', exact: true }).click()
  await expect(main).toContainText(CALENDARS[1].title)
  await expect(main).not.toContainText(CALENDARS[0].title)
  await expect(
    visitor.locator('[data-link-calendars]').getByRole('switch', { name: CALENDARS[0].name }),
  ).toHaveCount(0)

  expect((await api('DELETE', `/api/views/${viewId}`)).status).toBe(204)
  viewId = 0
  await visitor.reload()
  await expect(visitor.getByRole('heading', { name: 'A shared calendar' })).toBeVisible()
  expect(aliceProblems).toEqual([])
})

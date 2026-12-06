import { expect, test, type Page } from '@playwright/test'
import Database from 'better-sqlite3'
import { Temporal } from 'temporal-polyfill'
import { APP_ORIGIN, openSignedIn } from './session'

// Search for events (FR-34) with the real stack: alice puts an event about three months ahead into
// her calendar, far outside the weeks the calendar has loaded, with a guest. Search reads the range
// through the gateway and Radicale, finds it by the guest's name, and choosing it shows its week
// and opens it. The test removes the event at the end.
test.describe.configure({ mode: 'serial' })

const DB_PATH = '/tmp/e2e-live.db'
const STAMP = Date.now()
const UID = `search-${STAMP}`
const TITLE = `E2E search ${STAMP}`
const GUEST = `Quentin Searchable${STAMP}`

let page: Page
let bearer = ''
let sub = ''

function aliceSub(): string {
  const db = new Database(DB_PATH, { readonly: true, fileMustExist: true })
  try {
    return (
      db.prepare("SELECT oidc_sub FROM users WHERE username = 'alice'").get() as {
        oidc_sub: string
      }
    ).oidc_sub
  } finally {
    db.close()
  }
}

/** A date about three months ahead, in Berlin, as YYYYMMDD. */
const ahead = Temporal.Now.plainDateISO('Europe/Berlin').add({ days: 90 })
const day = ahead.toString().replace(/-/g, '')

async function bearerOf(target: Page): Promise<string> {
  const request = target.waitForRequest(
    (candidate) => candidate.url().includes('/api/') && !!candidate.headers()['authorization'],
  )
  await target.goto('/')
  return (await request).headers()['authorization']!
}

const eventUrl = () => `${APP_ORIGIN}/caldav/${sub}/def-calendar/${UID}.ics`

test.beforeAll(async ({ browser }) => {
  page = (await openSignedIn(browser, 'alice')).page
  bearer = await bearerOf(page)
  sub = aliceSub()
  const response = await page.request.put(eventUrl(), {
    headers: { authorization: bearer, 'content-type': 'text/calendar' },
    data: [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//e2e//EN',
      'BEGIN:VEVENT',
      `UID:${UID}`,
      'DTSTAMP:20261201T080000Z',
      `DTSTART;TZID=Europe/Berlin:${day}T100000`,
      `DTEND;TZID=Europe/Berlin:${day}T110000`,
      `SUMMARY:${TITLE}`,
      `ATTENDEE;CN=${GUEST}:mailto:quentin@example.org`,
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ].join('\r\n'),
  })
  expect([201, 204]).toContain(response.status())
})

test.afterAll(async () => {
  await page.request.delete(eventUrl(), { headers: { authorization: bearer } })
  await page.context().close()
})

test('finds an event three months ahead by its guest, and opens it on its date', async () => {
  await page.goto('/')
  await expect(page.locator('[data-calendar-main]')).toBeVisible()
  // not loaded: the calendar shows this week
  await expect(page.locator('[data-calendar-main]')).not.toContainText(TITLE)

  await page.getByRole('button', { name: 'Search events', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Search events' })
  await dialog.locator('input[data-search-field]').fill(`searchable${STAMP}`)
  const result = dialog.locator('[data-search-results] li')
  await expect(result).toHaveCount(1)
  await expect(result).toContainText(TITLE)
  await expect(dialog.locator('[data-search-problem]')).toHaveCount(0)

  await result.getByRole('button').click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('dialog', { name: TITLE })).toBeVisible()
  await expect(page.locator('[data-period-picker]:visible')).toContainText(String(ahead.year))
})

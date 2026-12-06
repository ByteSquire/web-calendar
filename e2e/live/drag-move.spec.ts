import { expect, test, type Page } from '@playwright/test'
import Database from 'better-sqlite3'
import { Temporal } from 'temporal-polyfill'
import { APP_ORIGIN, openSignedIn } from './session'

// Dragging an event to another time (FR-36) with the real stack: alice drags an event of her own
// calendar an hour later and Radicale has the new time; a repeating event asks "which events?"
// first, Cancel puts it back, "This event" moves that one occurrence only. The test removes its
// events at the end.
test.describe.configure({ mode: 'serial' })

const DB_PATH = '/tmp/e2e-live.db'
const STAMP = Date.now()
const SINGLE = `E2E drag ${STAMP}`
const SERIES = `E2E drag series ${STAMP}`
const today = Temporal.Now.plainDateISO('Europe/Berlin').toString().replace(/-/g, '')

let page: Page
let bearer = ''
let sub = ''

const eventUrl = (uid: string) => `${APP_ORIGIN}/caldav/${sub}/def-calendar/${uid}.ics`

function ics(uid: string, title: string, start: string, end: string, extra: string[] = []) {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//e2e//EN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    'DTSTAMP:20261201T080000Z',
    `DTSTART;TZID=Europe/Berlin:${today}T${start}`,
    `DTEND;TZID=Europe/Berlin:${today}T${end}`,
    `SUMMARY:${title}`,
    ...extra,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
}

async function put(uid: string, body: string) {
  const response = await page.request.put(eventUrl(uid), {
    headers: { authorization: bearer, 'content-type': 'text/calendar' },
    data: body,
  })
  expect([201, 204]).toContain(response.status())
}

const stored = async (uid: string) =>
  (await page.request.get(eventUrl(uid), { headers: { authorization: bearer } })).text()

const main = () => page.locator('[data-calendar-main]')

/** The entry's own text: "..., 10:00 to 11:00, Calendar ...". */
const describe = (title: string) =>
  main()
    .getByText(title)
    .first()
    .evaluate((el) => {
      for (let e: Element | null = el; e; e = e.parentElement) {
        const text = e.textContent ?? ''
        if (/\d\d:\d\d to \d\d:\d\d/.test(text) && text.includes('Calendar')) return text
      }
      return ''
    })

/** Drags the entry titled `title` one hour later (two 32 px slots). */
async function dragHourLater(title: string) {
  const box = (await main().getByText(title).first().boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + 32, { steps: 5 })
  await page.mouse.move(x, y + 64, { steps: 5 })
  await page.mouse.up()
}

test.beforeAll(async ({ browser }) => {
  page = (await openSignedIn(browser, 'alice')).page
  await page.setViewportSize({ width: 1280, height: 1200 })
  const request = page.waitForRequest(
    (candidate) => candidate.url().includes('/api/') && !!candidate.headers()['authorization'],
  )
  await page.goto('/')
  bearer = (await request).headers()['authorization']!
  const db = new Database(DB_PATH, { readonly: true, fileMustExist: true })
  try {
    sub = (
      db.prepare("SELECT oidc_sub FROM users WHERE username = 'alice'").get() as {
        oidc_sub: string
      }
    ).oidc_sub
  } finally {
    db.close()
  }
  await put(`drag-${STAMP}`, ics(`drag-${STAMP}`, SINGLE, '100000', '110000'))
  await put(
    `drag-series-${STAMP}`,
    ics(`drag-series-${STAMP}`, SERIES, '130000', '140000', ['RRULE:FREQ=WEEKLY;COUNT=4']),
  )
})

test.afterAll(async () => {
  for (const uid of [`drag-${STAMP}`, `drag-series-${STAMP}`]) {
    await page.request.delete(eventUrl(uid), { headers: { authorization: bearer } })
  }
  await page.context().close()
})

test('alice drags her event an hour later, and Radicale has the new time', async () => {
  await page.goto('/')
  await expect.poll(() => describe(SINGLE)).toContain('10:00 to 11:00')
  await dragHourLater(SINGLE)
  await expect(page.getByText('Event updated').first()).toBeVisible()
  await expect.poll(() => describe(SINGLE)).toContain('11:00 to 12:00')
  expect(await stored(`drag-${STAMP}`)).toContain(`DTSTART;TZID=Europe/Berlin:${today}T110000`)
})

test('a repeating event asks which events first; Cancel puts it back, "This event" moves one', async () => {
  await expect.poll(() => describe(SERIES)).toContain('13:00 to 14:00')
  await dragHourLater(SERIES)
  const ask = page.getByRole('dialog', { name: 'Edit repeating event' })
  await expect(ask).toBeVisible()
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await expect(ask).toBeHidden()
  await expect.poll(() => describe(SERIES)).toContain('13:00 to 14:00')

  await dragHourLater(SERIES)
  await expect(ask).toBeVisible()
  await ask.getByRole('radio', { name: 'This event', exact: true }).check()
  await ask.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByText('Event updated').first()).toBeVisible()
  await expect.poll(() => describe(SERIES)).toContain('14:00 to 15:00')
  // one changed occurrence beside the series, which keeps its time
  const data = await stored(`drag-series-${STAMP}`)
  expect(data).toContain('RECURRENCE-ID')
  expect(data).toContain(`DTSTART;TZID=Europe/Berlin:${today}T130000`)
})

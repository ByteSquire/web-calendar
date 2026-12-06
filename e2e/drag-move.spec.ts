import { expect, test, type Locator, type Page } from '@playwright/test'
import { openApp, switchView } from './helpers'

// Dragging an event to another time (FR-36), in the demo's events: on a desktop (a mouse), an
// entry the person may edit moves to where it is dropped and resizes from its lower edge; an entry
// of a subscription stays put. In the split view an entry moves along its row. The calendar's
// FullCalendar classes are hashed, so entries are found by their text and their accessible label
// ("Design review, Wed, 28 Oct 2026, 13:00 to 14:00, ..."). The live spec saves to Radicale.
test.skip(
  ({ isMobile, hasTouch }) => isMobile || hasTouch,
  'dragging is offered with a mouse; a touch screen uses Edit',
)

const HOUR = 64 // two 30-minute slots of 32 px in the time grid

const main = (page: Page) => page.locator('[data-calendar-main]')
/** The entry's block: the nearest box around its title that is as tall as its time. */
async function blockOf(entry: Locator) {
  return entry.evaluate((el) => {
    for (let e: Element | null = el; e; e = e.parentElement) {
      const r = e.getBoundingClientRect()
      if (r.height > 40) return { x: r.x, y: r.y, width: r.width, height: r.height }
    }
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  })
}

async function drag(page: Page, from: { x: number; y: number }, by: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + by.x / 2, from.y + by.y / 2, { steps: 5 })
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 5 })
  await page.mouse.up()
}

/** The entry's own text, which names its date and time ("..., 13:00 to 14:00, Calendar Team"). */
const describeEntry = (scope: Locator, title: string) =>
  scope
    .getByText(title)
    .first()
    .evaluate((el) => {
      for (let e: Element | null = el; e; e = e.parentElement) {
        const text = e.textContent ?? ''
        if (/ to |, \w{3}, /.test(text) && text.includes('Calendar'))
          return text.replace(/\s+/g, ' ')
      }
      return ''
    })
const label = (page: Page, title: string) => describeEntry(main(page), title)

/** "14:00 to 15:00" from an entry's text, as minutes since midnight. */
function timesOf(text: string): [number, number] {
  const match = /(\d\d):(\d\d) to (\d\d):(\d\d)/.exec(text)
  if (!match) throw new Error(`no time in ${text}`)
  const [, h1, m1, h2, m2] = match.map(Number) as [number, number, number, number, number]
  return [h1 * 60 + m1, h2 * 60 + m2]
}

test('an entry moves an hour later when dragged, and grows from its lower edge', async ({
  page,
}) => {
  const { errors } = await openApp(page)
  await switchView(page, 'Week')
  await expect.poll(() => label(page, 'Design review')).toMatch(/\d\d:\d\d to \d\d:\d\d/)
  const [start, end] = timesOf(await label(page, 'Design review'))

  const box = await blockOf(main(page).getByText('Design review').first())
  await drag(page, { x: box.x + box.width / 2, y: box.y + 12 }, { x: 0, y: HOUR })
  await expect
    .poll(async () => timesOf(await label(page, 'Design review')))
    .toEqual([start + 60, end + 60])

  const moved = await blockOf(main(page).getByText('Design review').first())
  await drag(
    page,
    { x: moved.x + moved.width / 2, y: moved.y + moved.height - 3 },
    { x: 0, y: HOUR },
  )
  await expect
    .poll(async () => timesOf(await label(page, 'Design review')))
    .toEqual([start + 60, end + 120])
  // a drag is not a click: nothing opened
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('an entry of a subscription stays where it is', async ({ page }) => {
  await openApp(page)
  await switchView(page, 'Week')
  const holiday = main(page).getByText('Company holiday').first()
  const before = (await holiday.boundingBox())!
  await drag(
    page,
    { x: before.x + before.width / 2, y: before.y + before.height / 2 },
    { x: -150, y: 0 },
  )
  const after = (await holiday.boundingBox())!
  expect(Math.round(after.x)).toBe(Math.round(before.x))
})

test('in the split view an entry moves along its row to another day', async ({ page }) => {
  await openApp(page)
  await switchView(page, 'Split')
  const split = page.locator('.split-view')
  const entry = split.getByText('Design review').first()
  const box = (await entry.boundingBox())!
  // one day to the right: the width of a day column in the week
  const dayWidth = await split.evaluate((el) => {
    const xs = [
      ...new Set(
        [...el.querySelectorAll('[data-date]')].map((c) => Math.round(c.getBoundingClientRect().x)),
      ),
    ].sort((a, b) => a - b)
    return xs.length > 1 ? xs[1]! - xs[0]! : 0
  })
  expect(dayWidth).toBeGreaterThan(40)
  await drag(page, { x: box.x + 6, y: box.y + box.height / 2 }, { x: dayWidth, y: 0 })
  // the next day, and still in its own calendar (a row is never changed by a drag)
  await switchView(page, 'Week')
  await expect.poll(() => label(page, 'Design review')).toContain('Thu, 29 Oct')
  await expect.poll(() => label(page, 'Design review')).toContain('Calendar Team')
})

test('a copy of a calendar under several views moves the event itself', async ({ page }) => {
  await openApp(page)
  await switchView(page, 'Split')
  await page.getByRole('combobox', { name: 'Group calendars' }).click()
  await page.getByRole('option', { name: 'By view' }).click()
  const split = page.locator('.split-view')
  const copies = split.getByText('Design review')
  await expect(copies).not.toHaveCount(1)
  const count = await copies.count()
  const entry = copies.nth(1)
  const box = (await entry.boundingBox())!
  const dayWidth = await split.evaluate((el) => {
    const xs = [
      ...new Set(
        [...el.querySelectorAll('[data-date]')].map((c) => Math.round(c.getBoundingClientRect().x)),
      ),
    ].sort((a, b) => a - b)
    return xs.length > 1 ? xs[1]! - xs[0]! : 0
  })
  await drag(page, { x: box.x + 6, y: box.y + box.height / 2 }, { x: dayWidth, y: 0 })
  // Every copy follows, as the event moved; none stays behind.
  await expect(copies).toHaveCount(count)
  await expect
    .poll(
      async () =>
        new Set(
          await copies.evaluateAll((els) =>
            els.map((e) => Math.round(e.getBoundingClientRect().x)),
          ),
        ).size,
    )
    .toBe(1)
  await expect
    .poll(async () => (await copies.first().boundingBox())!.x)
    .toBeGreaterThan(box.x + dayWidth / 2)
  await switchView(page, 'Week')
  await expect.poll(() => label(page, 'Design review')).toContain('Thu, 29 Oct')
})

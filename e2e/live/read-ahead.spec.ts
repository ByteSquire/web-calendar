import { expect, test, type Page } from '@playwright/test'
import { openSignedIn } from './session'

// Reading ahead with the real stack (design §7, "Reading ahead"): once a week is shown, the weeks
// either side are read in the background, so a step to the next or the previous week is answered
// from the cache. The page then reads ahead of the new week, in the background, with the wider
// range; a read of the narrow range the step itself needs would show that the cache missed. The
// CalDAV reports are told apart by the length of their time range.
let page: Page
let problems: string[] = []
/** The days each CalDAV report of the page asks for. */
const reports: number[] = []

test.beforeAll(async ({ browser }) => {
  const session = await openSignedIn(browser, 'alice')
  page = session.page
  problems = session.problems
  page.on('request', (request) => {
    if (request.method() !== 'REPORT' || !request.url().includes('/caldav/')) return
    const range = /time-range start="(\d{8}T\d{6}Z)" end="(\d{8}T\d{6}Z)"/.exec(
      request.postData() ?? '',
    )
    if (!range) return
    const at = (value: string) =>
      Date.UTC(+value.slice(0, 4), +value.slice(4, 6) - 1, +value.slice(6, 8))
    reports.push(Math.round((at(range[2]!) - at(range[1]!)) / 86_400_000))
  })
})

test.afterAll(async () => {
  await page.context().close()
})

/** Waits until no CalDAV report has started for a while: the reads ahead are done. */
async function settled(): Promise<number> {
  let count = -1
  while (count !== reports.length) {
    count = reports.length
    await page.waitForTimeout(600)
  }
  return count
}

test('a step to the next or the previous week reads only ahead, never what it shows', async () => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Week', exact: true }).click()
  await expect(page.locator('[data-calendar-main]')).toBeVisible()
  const before = await settled()
  // The week as shown (a week, a week either side, a day of padding each), then the read ahead.
  expect(reports.slice(0, before)).toContain(23)
  expect(Math.max(...reports.slice(0, before))).toBe(37)

  await page.getByRole('button', { name: 'Next week' }).click()
  await settled()
  await page.getByRole('button', { name: 'Previous week' }).click()
  const after = await settled()
  expect(after).toBeGreaterThan(before)
  expect(reports.slice(before)).not.toContain(23)
  expect(new Set(reports.slice(before))).toEqual(new Set([37]))
  expect(problems).toEqual([])
})

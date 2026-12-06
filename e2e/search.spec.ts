import { expect, test, type Page } from '@playwright/test'
import { scan, settleAnimations } from './axe-scan'
import { TODAY, isTouch, openApp, press } from './helpers'

// Search for events (FR-34), in the demo's events: the magnifier in the top bar (or Ctrl+K) opens
// a dialog that finds events by title, place, description, categories and people, in the
// calendars switched on and with the filters in use, in a range of dates around today. Choosing a
// result shows its date and opens it. The live spec reads a range through Radicale.
async function openWithRunningClock(page: Page) {
  const opened = await openApp(page)
  // A frozen Date.now() makes Vue skip the pointerdown handler of a pop-up (dark-mode-switch spec).
  await page.clock.setSystemTime(TODAY)
  return opened
}

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Search events' })
const field = (page: Page) => dialog(page).locator('input[data-search-field]')
const results = (page: Page) => dialog(page).locator('[data-search-results] li')

async function openSearch(page: Page): Promise<void> {
  await press(page.getByRole('button', { name: 'Search events', exact: true }))
  await expect(dialog(page)).toBeVisible()
}

async function find(page: Page, query: string): Promise<void> {
  await field(page).fill(query)
}

const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Views and calendars' })

test.describe('search', () => {
  test('finds by title, place and person, and says how many', async ({ page }) => {
    const { errors } = await openWithRunningClock(page)
    await openSearch(page)
    await find(page, 'dentist')
    await expect(dialog(page).getByRole('status')).toHaveText('1 event found.')
    await expect(results(page)).toHaveCount(1)
    await expect(results(page).first()).toContainText('Dentist')
    await expect(results(page).first()).toContainText('Personal')

    await find(page, 'lakeside')
    await expect(results(page)).toHaveText([/Engineering offsite/])
    await find(page, 'SAM lee')
    await expect(results(page)).toHaveText([/1:1 with Sam/])
    await find(page, 'sprint')
    await expect(results(page)).toHaveCount(2)
    await find(page, 'nothing like this')
    await expect(dialog(page).getByRole('status')).toHaveText('No events found.')
    await expect(results(page)).toHaveCount(0)

    await find(page, 'sprint')
    for (const button of await dialog(page).locator('[data-search-results] button').all()) {
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(43.5)
    }
    await settleAnimations(page)
    expect(await scan(page)).toEqual([])
    expect(errors).toEqual([])
  })

  test('a result shows its date and opens the event', async ({ page }) => {
    await openWithRunningClock(page)
    await press(page.locator('[data-period-picker]:visible'))
    const calendar = page.getByRole('dialog', { name: 'Choose a date' })
    await press(calendar.getByRole('button', { name: 'Next month' }))
    await press(calendar.getByText('18', { exact: true }).first())
    await expect(page.locator('[data-period-picker]:visible')).toContainText('16 – 22 Nov')

    await openSearch(page)
    await find(page, 'design review')
    await press(results(page).first().getByRole('button'))
    await expect(dialog(page)).toBeHidden()
    await expect(page.locator('[data-period-picker]:visible')).toContainText('26 Oct – 1 Nov')
    await expect(page.getByRole('dialog', { name: 'Design review' })).toBeVisible()
  })

  test('opens with Ctrl+K, with the focus in the field, and gives it back', async ({ page }) => {
    test.skip(isTouch(), 'a keyboard')
    await openWithRunningClock(page)
    const magnifier = page.getByRole('button', { name: 'Search events', exact: true })
    await expect(magnifier).toHaveAttribute('title', 'Search events (Ctrl+K)')
    await magnifier.focus()
    await page.keyboard.press('Control+k')
    await expect(dialog(page)).toBeVisible()
    await expect(field(page)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toBeHidden()
    await expect(magnifier).toBeFocused()
  })

  test('looks only in the calendars switched on, with the filters in use', async ({ page }) => {
    test.skip(test.info().project.name !== 'desktop', 'uses the sidebar column, runs once')
    await openWithRunningClock(page)
    // Personal is switched off: its dentist is not found
    const calendars = sidebar(page)
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Calendars', exact: true }) })
    await calendars.getByRole('switch', { name: 'Personal', exact: true }).click()
    await openSearch(page)
    await find(page, 'dentist')
    await expect(dialog(page).getByRole('status')).toHaveText('No events found.')
    await page.keyboard.press('Escape')

    // "Hide cancelled" leaves out the cancelled vendor demo
    await openSearch(page)
    await find(page, 'vendor')
    await expect(results(page)).toHaveCount(1)
    await page.keyboard.press('Escape')
    await sidebar(page).getByRole('switch', { name: 'Hide cancelled', exact: true }).click()
    await openSearch(page)
    await find(page, 'vendor')
    await expect(results(page)).toHaveCount(0)
  })

  test('searches the range of dates set, refuses a wrong one, and goes back to the default', async ({
    page,
  }) => {
    await openWithRunningClock(page)
    await openSearch(page)
    await find(page, 'dentist')
    await expect(results(page)).toHaveCount(1)
    const from = dialog(page).getByLabel('From')
    await expect(from).toHaveValue('2026-09-29')
    await expect(dialog(page).getByLabel('To')).toHaveValue('2027-10-29')

    // from after the dentist: not found
    await from.fill('2026-11-15')
    await expect(results(page)).toHaveCount(0)
    await from.fill('2028-01-01')
    await expect(dialog(page).getByRole('alert')).toHaveText('The start must not be after the end.')
    await press(dialog(page).getByRole('button', { name: 'Default range' }))
    await expect(from).toHaveValue('2026-09-29')
    await expect(results(page)).toHaveCount(1)
  })
})

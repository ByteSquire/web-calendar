import { expect, test, type Page } from '@playwright/test'
import { scan } from './axe-scan'
import { openApp, switchView } from './helpers'

// Grouping the split view's rows (FR-6): each person picks nothing, the kind, the owner or the
// views. The headings are FullCalendar's group rows (aria-level 1), named by their header cell (the
// row element itself is empty and owns its cells), so they are read from the tree; by view, a
// calendar in several views is a row under each. The choice is kept in this browser.
const timeline = (page: Page) => page.locator('.split-timeline')
/** The names of the group headings, in order. */
async function headings(page: Page): Promise<string[]> {
  const tree = await timeline(page).ariaSnapshot()
  return [...tree.matchAll(/row "([^"]*)"[^\n]*\[level=1\]/g)].map((match) => match[1]!)
}

async function groupBy(page: Page, name: string) {
  await page.getByRole('combobox', { name: 'Group calendars' }).click()
  await page.getByRole('option', { name }).click()
  await expect(page.getByRole('combobox', { name: 'Group calendars' })).toHaveText(name)
}

test.describe('split view groups', () => {
  test('are off at first, and group by kind and by owner under named headings', async ({
    page,
  }) => {
    await openApp(page)
    await switchView(page, 'Split')
    await expect(page.getByRole('combobox', { name: 'Group calendars' })).toHaveText('No groups')
    await expect(timeline(page).getByRole('rowheader').first()).toBeVisible()
    expect(await headings(page)).toEqual([])

    await groupBy(page, 'By kind')
    await expect
      .poll(() => headings(page))
      .toEqual(['Mine', 'Shared with me', 'Subscriptions', 'Resources'])
    await groupBy(page, 'By owner')
    await expect
      .poll(() => headings(page))
      .toEqual(['Alex Doe', 'Robin Park', 'Subscriptions', 'Resources'])
    // The value FullCalendar sorts by never shows.
    await expect(timeline(page).getByText(/^\d{4}:/)).toHaveCount(0)
  })

  test('by view repeat a calendar under every view that holds it, and stay after a reload', async ({
    page,
  }) => {
    await openApp(page)
    await switchView(page, 'Split')
    await groupBy(page, 'By view')
    await expect.poll(async () => (await headings(page))[0]).toBe('My week')
    const teamRows = timeline(page).getByRole('rowheader', { name: 'Team', exact: true })
    expect(await teamRows.count()).toBeGreaterThan(2) // a view called Team, and Team under views

    // A copy opens the event itself.
    await timeline(page).getByText('Design review').last().click()
    const sheet = page.getByRole('dialog', { name: 'Design review' })
    await expect(sheet).toBeVisible()
    await page.keyboard.press('Escape')
    // Let the sheet close before opening the app again; a navigation meanwhile is aborted.
    await expect(sheet).toBeHidden()

    // Opened again, as a reload would: the choice comes from this browser.
    await openApp(page)
    await switchView(page, 'Split')
    await expect(page.getByRole('combobox', { name: 'Group calendars' })).toHaveText('By view')
    await expect.poll(async () => (await headings(page))[0]).toBe('My week')

    await groupBy(page, 'No groups')
    await expect.poll(() => headings(page)).toEqual([])
  })

  test('stay open: a group has no fold control, which a keyboard could not reach', async ({
    page,
  }) => {
    await openApp(page)
    await switchView(page, 'Split')
    await groupBy(page, 'By kind')
    const resources = timeline(page).getByRole('rowheader', { name: 'Resources', exact: true })
    await resources.click()
    await expect(timeline(page).getByRole('rowheader', { name: 'Van' })).toBeVisible()
    await expect(resources.locator('svg')).toBeHidden()
  })

  test('pass an accessibility scan, grouped by view', async ({ page }) => {
    await openApp(page)
    await switchView(page, 'Split')
    await groupBy(page, 'By view')
    await expect.poll(async () => (await headings(page)).length).toBeGreaterThan(1)
    expect(await scan(page)).toEqual([])
  })

  test('are offered for rows only: calendars side by side have no groups', async ({ page }) => {
    await openApp(page)
    await switchView(page, 'Split')
    await page.getByRole('button', { name: 'Swap rows and columns' }).click()
    await expect(page.getByRole('combobox', { name: 'Group calendars' })).toHaveCount(0)
  })
})

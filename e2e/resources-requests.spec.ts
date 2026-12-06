import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { settleAnimations } from './axe-scan'
import { TODAY, expectOpenFocus, openApp, press, settledDialogs, toast } from './helpers'

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

async function violations(page: Page, within?: string): Promise<string[]> {
  await settleAnimations(page)
  const builder = new AxeBuilder({ page }).withTags(WCAG)
  const { violations } = await (within ? builder.include(within) : builder).analyze()
  return violations.map((violation) => violation.id)
}

// The booking requests page in demo mode: local mock rows, no API calls.
test.describe('resource bookings (demo)', () => {
  test('lists requests with an overlap hint; accepting declines the overlapping one', async ({
    page,
  }) => {
    const api: string[] = []
    page.on('request', (request) => {
      if (request.url().includes('/api/resources')) api.push(request.url())
    })
    await openApp(page)
    await page.goto('/resources/requests')
    await expect(page.getByRole('heading', { level: 1, name: 'Resource bookings' })).toBeVisible()
    await expect(page.locator('[data-request]')).toHaveCount(2)
    await expect(page.locator('[data-overlap]').first()).toBeVisible()
    await press(page.getByRole('button', { name: /^Accept Priya Nair/ }))
    await expect(page.locator('[data-request]')).toHaveCount(0)
    await expect(toast(page, /1 overlapping request/)).toBeVisible()
    expect(api).toEqual([])
  })

  test('cancels an own booking', async ({ page }) => {
    await openApp(page)
    await page.goto('/resources/requests')
    await expect(page.locator('[data-mine]')).toHaveCount(1)
    await press(page.getByRole('button', { name: /^Cancel booking of Van/ }))
    await expect(page.locator('[data-mine-none]')).toBeVisible()
  })

  test('a manager switches approval off; a free time is then booked at once, a taken one warns', async ({
    page,
  }) => {
    const { errors } = await openApp(page)
    // A frozen clock keeps a select from opening (e2e/add-event.spec.ts): let it run.
    await page.clock.setSystemTime(TODAY)
    await page.goto('/resources/requests')
    const managed = page.getByRole('region', { name: 'Resources you manage' })
    const approval = managed.getByRole('switch', { name: 'Bookings of Room A need approval' })
    await expect(approval).toBeChecked()
    await press(approval)
    await expect(approval).not.toBeChecked()
    // Priya's and Tom's requests overlap each other, so both still wait.
    await expect(toast(page, 'Bookings of Room A no longer need approval.')).toBeVisible()
    await expect(page.locator('[data-request]')).toHaveCount(2)
    // The whole row, label included, takes the press: at least 44 px high.
    const row = await managed.locator('[data-managed-resource]').first().boundingBox()
    expect(row!.height).toBeGreaterThanOrEqual(44)
    expect(await violations(page)).toEqual([])

    await press(page.getByRole('link', { name: 'Back to calendar' }))
    const addRoomA = async (title: string) => {
      await press(page.getByRole('button', { name: 'Add', exact: true }))
      const dialog = page.getByRole('dialog', { name: 'Add event' })
      await expectOpenFocus(dialog, dialog.getByLabel('Title'))
      await dialog.getByLabel('Title').fill(title)
      await dialog.getByLabel('Add a resource').click()
      await page.getByRole('option', { name: 'Room A' }).click()
      return dialog
    }

    const first = await addRoomA('Planning')
    await expect(first.locator('[data-resource-conflicts]')).toHaveText('')
    await press(first.getByRole('button', { name: 'Add event' }))
    await expect(first).toBeHidden()
    await expect(page.getByText('Room A booked.').first()).toBeVisible()

    // The same time again: the dialog says who holds it, and booking anyway asks a manager.
    const second = await addRoomA('Planning, again')
    const warning = second.locator('[data-resource-conflicts]')
    await expect(warning).toContainText('Already taken at this time')
    await expect(warning).toContainText(/Room A is booked by You, /)
    await expect(warning).toContainText('your booking waits until a manager decides')
    await expect(second.getByRole('button', { name: 'Add event' })).toBeEnabled()
    await settledDialogs(page)
    expect(await violations(page, '[role="dialog"]')).toEqual([])
    await press(second.getByRole('button', { name: 'Add event' }))
    await expect(second).toBeHidden()
    await expect(page.getByText('Room A requested, waiting for approval.').first()).toBeVisible()
    expect(errors).toEqual([])
  })
})

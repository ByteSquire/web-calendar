import { expect, test, type Page } from '@playwright/test'
import { scan, settleAnimations } from './axe-scan'
import { TODAY, isTouch, openApp, press } from './helpers'

// The date picker (FR-35): the shown period is a button in the top bar that opens a month
// calendar; a date chosen there shows the period that holds it, in the view type that is shown.
// From 1024 px it sits in the date navigation, below that in the top bar's first row.
// A frozen Date.now() makes Vue skip the pointerdown handler that opens a pop-up (see
// e2e/dark-mode-switch.spec.ts): the time runs here.
async function openWithRunningClock(page: Page) {
  const opened = await openApp(page)
  await page.clock.setSystemTime(TODAY)
  return opened
}

const picker = (page: Page) => page.locator('[data-period-picker]:visible')
const calendar = (page: Page) => page.getByRole('dialog', { name: 'Choose a date' })

test.describe('the date picker', () => {
  test('opens from the period, on the shown day, and jumps to a chosen date', async ({ page }) => {
    const { errors } = await openWithRunningClock(page)
    await expect(picker(page)).toHaveCount(1)
    await expect(picker(page)).toHaveAccessibleName('26 Oct – 1 Nov 2026, choose a date')
    await expect(picker(page)).toHaveAttribute('aria-haspopup', 'dialog')
    await press(picker(page))
    await expect(calendar(page)).toBeVisible()
    await expect(picker(page)).toHaveAttribute('aria-expanded', 'true')
    // the shown day is marked; each day is a 44 px target
    const shown = calendar(page).locator('[data-selected]')
    await expect(shown).toHaveText('29')
    // measured once the pop-up has scaled in
    await settleAnimations(page)
    const box = await shown.boundingBox()
    expect(box!.width).toBeGreaterThanOrEqual(43.5)
    expect(box!.height).toBeGreaterThanOrEqual(43.5)
    expect(await scan(page)).toEqual([])

    await press(calendar(page).getByRole('button', { name: 'Next month' }))
    await press(calendar(page).getByText('18', { exact: true }).first())
    await expect(calendar(page)).toBeHidden()
    await expect(picker(page)).toHaveAccessibleName('16 – 22 Nov 2026, choose a date')
    expect(errors).toEqual([])
  })

  test('is used by keyboard, and Escape gives the focus back', async ({ page }) => {
    test.skip(isTouch(), 'a keyboard')
    await openWithRunningClock(page)
    await picker(page).focus()
    await page.keyboard.press('Enter')
    await expect(calendar(page)).toBeVisible()
    // the focus is on the shown day: a week on, then the next month
    await expect(page.locator(':focus')).toHaveText('29')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('PageDown')
    await page.keyboard.press('Enter')
    await expect(calendar(page)).toBeHidden()
    await expect(picker(page)).toHaveAccessibleName('30 Nov – 6 Dec 2026, choose a date')

    await page.keyboard.press('Enter')
    await expect(calendar(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(calendar(page)).toBeHidden()
    await expect(picker(page)).toBeFocused()
  })

  test('a tap beside it only closes it: nothing under the tap reacts', async ({ page }) => {
    await openWithRunningClock(page)
    await press(picker(page))
    await expect(calendar(page)).toBeVisible()
    // an empty part of the grid below the calendar: a tap there would otherwise ask for a new event
    const panel = (await calendar(page).boundingBox())!
    const main = (await page.locator('main').boundingBox())!
    const x = main.x + main.width - 12
    const y = Math.min(panel.y + panel.height + 24, main.y + main.height - 12)
    expect(x > panel.x + panel.width || y > panel.y + panel.height, 'beside the calendar').toBe(
      true,
    )
    if (isTouch()) await page.touchscreen.tap(x, y)
    else await page.mouse.click(x, y)
    await expect(calendar(page)).toBeHidden()
    await page.waitForTimeout(600)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.locator('[data-period-picker-shield]')).toHaveCount(0)
  })

  test('stays within the screen, also on a phone held sideways', async ({ page }) => {
    await openWithRunningClock(page)
    await press(picker(page))
    await expect(calendar(page)).toBeVisible()
    await settleAnimations(page)
    const box = (await calendar(page).boundingBox())!
    const { width, height } = page.viewportSize()!
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.y + box.height).toBeLessThanOrEqual(height + 0.5)
    expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5)
    // every day can be reached: the last row scrolls into view inside it
    const last = calendar(page).locator('[data-reka-calendar-cell-trigger]').last()
    await last.scrollIntoViewIfNeeded()
    const cell = (await last.boundingBox())!
    expect(cell.y + cell.height).toBeLessThanOrEqual(height + 0.5)
  })

  test('keeps the view type', async ({ page }) => {
    await openWithRunningClock(page)
    await press(page.getByRole('button', { name: 'Month', exact: true }))
    await press(picker(page))
    await press(calendar(page).getByRole('button', { name: 'Next year' }))
    await press(calendar(page).getByText('15', { exact: true }).first())
    await expect(picker(page)).toHaveAccessibleName('October 2027, choose a date')
    await expect(page.getByRole('button', { name: 'Month', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })
})

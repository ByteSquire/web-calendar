import { expect, test, type Locator, type Page } from '@playwright/test'

/** The date the mock data is anchored to: Thursday 29 October 2026, in the week of Mon 26 Oct. */
export const TODAY = new Date('2026-10-29T10:00:00+01:00')

export const VIEW_TYPES = ['Day', '5 days', 'Week', 'Month', 'Year', 'Split', 'List'] as const

export interface OpenedApp {
  /** Page errors and console errors collected since the page opened. */
  errors: string[]
}

/**
 * Open the app with a fixed clock (`now`, default `TODAY`) at `path`; resolves when the calendar
 * area is there.
 */
export async function openApp(page: Page, now: Date = TODAY, path = '/'): Promise<OpenedApp> {
  const errors: string[] = []
  // WebKit reports "ResizeObserver loop completed with undelivered notifications" when
  // FullCalendar lays out inside its own observer callback. The spec defines it as non-fatal.
  const benign = /^ResizeObserver loop (completed with undelivered notifications|limit exceeded)/
  page.on('pageerror', (error) => {
    if (!benign.test(error.message)) errors.push(error.message)
  })
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.clock.setFixedTime(now)
  await page.goto(path)
  await expect(page.locator('[data-calendar-main]')).toBeVisible()
  return { errors }
}

/**
 * A toast (`useNotify`) with this text, by its title. Not by the role of its region: while a dialog
 * is open everything outside it, the toasts too, is hidden from assistive technology.
 */
export function toast(page: Page, text: string | RegExp): Locator {
  return page.locator('ol li [data-slot="title"]').filter({ hasText: text }).first()
}

export function isTouch(): boolean {
  return Boolean(test.info().project.use.hasTouch)
}

/** Tap on touch projects, click otherwise. Both scroll the element into view first. */
export async function press(locator: Locator): Promise<void> {
  if (isTouch()) await locator.tap()
  else await locator.click()
}

/**
 * Presses the plus of a sidebar section (`add` is its name, such as "Add category") and returns the
 * field that shows: under the heading on a large screen, in a pop-up on a small one. Enter in the
 * field adds, and the field closes when the entry was accepted. Views and filters have a dialog
 * instead (`openAddDialog`).
 */
export async function openAddField(page: Page, add: string, label: string): Promise<Locator> {
  await press(page.getByRole('button', { name: add, exact: true }).first())
  const field = page.getByLabel(label, { exact: true })
  await expect(field).toBeVisible()
  return field
}

/** Presses the plus of the views or the filters ("Add view", "Add filter"); returns its dialog. */
export async function openAddDialog(page: Page, add: 'Add view' | 'Add filter'): Promise<Locator> {
  await press(page.getByRole('button', { name: add, exact: true }).first())
  const dialog = page.getByRole('dialog', { name: add, exact: true })
  await expect(dialog).toBeVisible()
  return dialog
}

/**
 * Where the focus is once a dialog has opened: on `control` (its first or safest one), or, on a
 * touch screen, on the dialog itself, so that no keyboard opens and no ring shows under the finger.
 */
export async function expectOpenFocus(dialog: Locator, control: Locator): Promise<void> {
  if (isTouch()) {
    await expect(dialog).toBeFocused()
    await expect(control).not.toBeFocused()
  } else {
    await expect(control).toBeFocused()
  }
}

export function viewButton(page: Page, name: (typeof VIEW_TYPES)[number]): Locator {
  return page.getByRole('group', { name: 'View type' }).getByRole('button', { name, exact: true })
}

export async function switchView(page: Page, name: (typeof VIEW_TYPES)[number]): Promise<void> {
  await press(viewButton(page, name))
  await expect(viewButton(page, name)).toHaveAttribute('aria-pressed', 'true')
}

/** The period select above the split and the list view (PeriodSwitcher.vue). */
export function periodSelect(page: Page): Locator {
  return page.getByRole('combobox', { name: 'Period' })
}

/** Chooses a period, such as "Day" or "Custom range", in that select. */
export async function chooseSpan(page: Page, name: string): Promise<void> {
  await press(periodSelect(page))
  await press(page.getByRole('option', { name, exact: true }))
  await expect(periodSelect(page)).toHaveText(name)
}

/** The calendar area that holds the standard views; the split view has its own container. */
export function viewport(page: Page): { width: number; height: number } {
  const size = page.viewportSize()
  if (!size) throw new Error('no viewport')
  return size
}

/** A touch of `radius` px at the point, sent as Chromium sends the finger of a real phone. */
async function touch(page: Page, x: number, y: number, radius: number): Promise<void> {
  const session = await page.context().newCDPSession(page)
  const point = { x, y, radiusX: radius, radiusY: radius }
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await session.detach()
}

/** A touch where the touch screen is the input, a mouse press elsewhere, at the point. */
export async function pointAt(page: Page, x: number, y: number, radius = 1): Promise<void> {
  if (isTouch()) {
    await touch(page, x, y, radius)
    return
  }
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.up()
}

/**
 * Wait for the dialogs a gesture opens: a second one would show up within this time. A modal
 * hides the others from the accessibility tree, so they are found by their markup, not by role.
 */
export async function settledDialogs(page: Page): Promise<string[]> {
  await page.waitForTimeout(600)
  return page
    .locator('[role="dialog"]')
    .evaluateAll((items) =>
      items.map((item) => item.getAttribute('aria-label') ?? item.textContent?.slice(0, 20) ?? ''),
    )
}

export async function closeDialogs(page: Page): Promise<void> {
  while ((await page.locator('[role="dialog"]').count()) > 0) {
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
  }
}

/**
 * Lets the toasts that are open run out before the next press. A toast closes about 5 s after it
 * appears; on a small phone it covers the bottom of the screen, where a dialog's buttons are, and
 * a press under it would wait in vain. The clock (frozen by `setFixedTime`) is moved on for that.
 */
export async function waitOutToasts(page: Page): Promise<void> {
  await page.clock.runFor(6_000)
  await expect(page.locator('ol li [data-slot="title"]')).toHaveCount(0)
}

import { expect, test, type Locator } from '@playwright/test'
import { openApp } from './helpers'

// The organizer on a card of the week grid (design, "Organizer"): at the bottom right, and still
// there when parallel events narrow the cards. Parallel events sit side by side, so no card covers
// the name on another. The demo's Tuesday has "Focus block: roadmap" (08:00 to 11:30) and
// "Incident review" (09:00 to 10:00) at the same time, each with an organizer.
test.describe('organizer badge on parallel events', () => {
  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) < 1024,
    'needs day columns wide enough for two cards side by side',
  )

  const card = (page: import('@playwright/test').Page, title: string) =>
    page.locator('[data-calendar-main] .app-evt', { hasText: title })

  /** Whether the middle of `badge` belongs to `owner`: nothing else is drawn over it. */
  async function drawnOnTop(owner: Locator, badge: Locator): Promise<boolean> {
    const box = (await badge.boundingBox())!
    return owner.evaluate(
      (element, point) => element.contains(document.elementFromPoint(point.x, point.y)),
      { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    )
  }

  test('both parallel cards show their organizer at the bottom right, uncovered', async ({
    page,
  }) => {
    const { errors } = await openApp(page)
    await page
      .getByRole('group', { name: 'View type' })
      .getByRole('button', { name: 'Week' })
      .click()
    const focus = card(page, 'Focus block: roadmap')
    const review = card(page, 'Incident review')
    await expect(focus).toHaveCount(1)
    await expect(review).toHaveCount(1)

    for (const [entry, name] of [
      [focus, 'Alex Doe'],
      [review, 'Robin Park'],
    ] as const) {
      const badge = entry.locator('.app-evt-organizer')
      await expect(badge).toBeVisible()
      await expect(badge).toHaveAttribute('title', name)
      expect(await drawnOnTop(entry, badge)).toBe(true)
      // At the bottom right of its card.
      const box = (await entry.boundingBox())!
      const at = (await badge.boundingBox())!
      expect(box.x + box.width - (at.x + at.width)).toBeLessThan(8)
      expect(box.y + box.height - (at.y + at.height)).toBeLessThan(8)
    }

    // Side by side: the two cards do not overlap.
    const a = (await focus.boundingBox())!
    const b = (await review.boundingBox())!
    const overlap = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
    expect(overlap).toBeLessThanOrEqual(1)
    expect(errors).toEqual([])
  })
})

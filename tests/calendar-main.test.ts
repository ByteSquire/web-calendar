// @vitest-environment nuxt
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { Temporal } from 'temporal-polyfill'
import { clearNuxtState } from '#app'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { CalendarMain, EventSheet, UApp, USelect } from '#components'
import FullCalendar from '@fullcalendar/vue3'
import { useCalendarState } from '~/composables/useCalendarState'
import { VIEW_TYPES } from '~/utils/calendar-state'
import { fullCalendarViewName } from '~/utils/fullcalendar'

// The standard views and the event sheet inside a real Nuxt UI app.
const Shell = defineComponent({
  render: () => h(UApp, null, { default: () => [h(CalendarMain), h(EventSheet)] }),
})

const STANDARD_VIEWS = VIEW_TYPES.filter((type) => type !== 'split')

const entries = () => [...document.querySelectorAll<HTMLElement>('.app-evt')]
const entryNamed = (title: string) =>
  entries().find((item) => item.textContent?.includes(title) ?? false)
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')
/** The period select above the list (PeriodSwitcher.vue), and a choice made in it. */
const periodSelect = () =>
  document.querySelector<HTMLElement>('button[role="combobox"][aria-label="Period"]')
const choosePeriod = (span: string) =>
  app.findComponent(USelect).vm.$emit('update:modelValue', span)
/** A date field of the custom range, and a date typed into it or Enter pressed in it. */
const rangeField = (name: string) =>
  document.querySelector<HTMLInputElement>(`form[aria-label="Custom range"] input[name="${name}"]`)!
const typeDate = (input: HTMLInputElement, value: string) => {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}
const pressEnter = (input: HTMLInputElement) =>
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
const dialogButton = (name: string) =>
  [...(dialog()?.querySelectorAll('button') ?? [])].find(
    (item) => item.textContent?.trim() === name,
  )

function calendarApi(app: Awaited<ReturnType<typeof mountSuspended>>) {
  return (app.findComponent(FullCalendar).vm as unknown as { getApi(): CalendarApi }).getApi()
}

interface CalendarApi {
  view: { type: string }
  getOption(name: string): unknown
  getDate(): Date
  formatIso(date: Date, omitTime: boolean): string
}

let app: Awaited<ReturnType<typeof mountSuspended>>
let consoleError: ReturnType<typeof vi.spyOn>
let consoleWarn: ReturnType<typeof vi.spyOn>

beforeEach(async () => {
  consoleError = vi.spyOn(console, 'error')
  consoleWarn = vi.spyOn(console, 'warn')
  app = await mountSuspended(Shell, { attachTo: document.body })
  await vi.waitFor(() => expect(entries().length).toBeGreaterThan(0))
})

afterEach(() => {
  expect(consoleError).not.toHaveBeenCalled()
  expect(consoleWarn).not.toHaveBeenCalled()
  vi.restoreAllMocks()
  app.unmount()
  // Only the calendar state: the colour mode lives in Nuxt state too, and the calendar needs it.
  clearNuxtState((key) => key.startsWith('cal-'))
})

describe('display zone', () => {
  it('passes a change of the zone on to FullCalendar while it is shown (FR-32)', async () => {
    const browser = Intl.DateTimeFormat().resolvedOptions().timeZone
    expect(calendarApi(app).getOption('timeZone')).toBe(browser)

    useUserTimeZone().value = 'Pacific/Kiritimati'
    await vi.waitFor(() =>
      expect(calendarApi(app).getOption('timeZone')).toBe('Pacific/Kiritimati'),
    )
    expect(entries().length).toBeGreaterThan(0)

    useUserTimeZone().value = null
    await vi.waitFor(() => expect(calendarApi(app).getOption('timeZone')).toBe(browser))
  })
})

/**
 * The mock events cover the current week only, so what a view shows would depend on the weekday the
 * suite runs on. One all-day stub event on every day of the last, the current and the next week
 * (Monday to Sunday) makes the days around today the same on every run.
 */
function addStubEventsAroundToday() {
  const { anchorDate, calendars, addEvent } = useCalendarState()
  const calendarId = calendars.value[0]!.id
  const monday = anchorDate.value.subtract({ days: anchorDate.value.dayOfWeek - 1 })
  for (let offset = -7; offset < 14; offset += 1) {
    const day = monday.add({ days: offset })
    addEvent({
      title: 'Stub event',
      calendarId,
      start: day.toString(),
      end: day.add({ days: 1 }).toString(),
      allDay: true,
    })
  }
}

describe('standard views', () => {
  it('renders events in every view and keeps the selected date', async () => {
    addStubEventsAroundToday()
    const { viewType, anchorDate } = useCalendarState()
    const date = anchorDate.value.add({ days: 2 })
    anchorDate.value = date

    for (const type of STANDARD_VIEWS) {
      viewType.value = type
      await vi.waitFor(() => {
        expect(calendarApi(app).view.type).toBe(fullCalendarViewName(type))
        expect(entries().length).toBeGreaterThan(0)
      })
      const api = calendarApi(app)
      expect(api.formatIso(api.getDate(), true)).toBe(date.toString())
      expect(document.querySelector(`.calendar-view-${type}`)).not.toBeNull()
    }
  })

  it('follows the date navigation of the shared state', async () => {
    const { anchorDate, next, prev } = useCalendarState()
    const start = anchorDate.value

    next()
    await vi.waitFor(() => {
      const api = calendarApi(app)
      expect(api.formatIso(api.getDate(), true)).toBe(start.add({ days: 7 }).toString())
    })

    prev()
    prev()
    await vi.waitFor(() => {
      const api = calendarApi(app)
      expect(api.formatIso(api.getDate(), true)).toBe(start.subtract({ days: 7 }).toString())
    })
  })

  it('lists a week, a month or a year with the period select above the list', async () => {
    const { viewType, listSpan, anchorDate } = useCalendarState()
    anchorDate.value = Temporal.PlainDate.from('2026-10-28')
    expect(periodSelect()).toBeNull()

    viewType.value = 'list'
    await vi.waitFor(() => expect(calendarApi(app).view.type).toBe('listWeek'))
    expect(periodSelect()!.textContent).toContain('Week')
    expect(
      (app.findComponent(USelect).props('items') as { label: string }[]).map((item) => item.label),
    ).toEqual(['Week', 'Month', 'Year', 'Custom range'])

    choosePeriod('year')
    await vi.waitFor(() => expect(calendarApi(app).view.type).toBe('listYear'))
    expect(listSpan.value).toBe('year')
    await vi.waitFor(() => expect(periodSelect()!.textContent).toContain('Year'))

    // A value that is no period of the list changes nothing.
    choosePeriod('5day')
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(listSpan.value).toBe('year')

    choosePeriod('month')
    await vi.waitFor(() => expect(calendarApi(app).view.type).toBe('listMonth'))
    const api = calendarApi(app)
    expect(api.formatIso(api.getDate(), true)).toBe('2026-10-28')
    listSpan.value = 'week'
  })

  it('follows the dates as they are typed, after a pause, and says what is wrong with one', async () => {
    const { viewType, anchorDate, customDays } = useCalendarState()
    anchorDate.value = Temporal.PlainDate.from('2026-10-28')
    viewType.value = 'list'
    await vi.waitFor(() => expect(calendarApi(app).view.type).toBe('listWeek'))

    choosePeriod('custom')
    await vi.waitFor(() => expect(calendarApi(app).view.type).toBe('listCustom'))
    // It starts as the week that was shown, and there is no button to press.
    expect(rangeField('range-from').value).toBe('2026-10-26')
    expect(rangeField('range-to').value).toBe('2026-11-01')
    expect(document.querySelector('form[aria-label="Custom range"] button')).toBeNull()

    typeDate(rangeField('range-from'), '2026-11-04')
    typeDate(rangeField('range-to'), '2026-11-17')
    await vi.waitFor(
      () => {
        const view = calendarApi(app).view as unknown as { activeStart: Date; activeEnd: Date }
        const api = calendarApi(app)
        expect([
          api.formatIso(view.activeStart, true),
          api.formatIso(view.activeEnd, true),
        ]).toEqual(['2026-11-04', '2026-11-18'])
      },
      { timeout: 3000 },
    )
    expect(customDays.value).toBe(14)

    // Wrong after a pause: said under the field, and the focus stays where the person is.
    typeDate(rangeField('range-to'), '2026-11-01')
    await vi.waitFor(
      () =>
        expect(document.body.textContent).toContain(
          'The end date must not be before the start date.',
        ),
      { timeout: 3000 },
    )
    expect(rangeField('range-to').getAttribute('aria-invalid')).toBe('true')
    expect(document.activeElement).not.toBe(rangeField('range-to'))
    expect(customDays.value).toBe(14)

    // Enter applies at once, and takes the focus to the wrong field.
    pressEnter(rangeField('range-from'))
    await vi.waitFor(() => expect(document.activeElement).toBe(rangeField('range-to')))
  })

  it('waits for a half-typed year and an emptied field until the focus leaves', async () => {
    const { viewType, anchorDate, customDays } = useCalendarState()
    anchorDate.value = Temporal.PlainDate.from('2026-10-28')
    viewType.value = 'list'
    await vi.waitFor(() => expect(calendarApi(app).view.type).toBe('listWeek'))
    choosePeriod('custom')
    await vi.waitFor(() => expect(calendarApi(app).view.type).toBe('listCustom'))
    const days = customDays.value
    const pause = () => new Promise((resolve) => setTimeout(resolve, 1000))

    // The year 0202 on the way to 2026 is not a range of 600,000 days.
    typeDate(rangeField('range-from'), '0202-10-26')
    await pause()
    expect(customDays.value).toBe(days)
    expect(document.body.textContent).not.toContain('Long range')

    typeDate(rangeField('range-from'), '')
    await pause()
    expect(document.body.textContent).not.toContain('Enter a start date.')

    rangeField('range-from').dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    await vi.waitFor(() => expect(document.body.textContent).toContain('Enter a start date.'))
    expect(customDays.value).toBe(days)
  })

  it('shows a range of any length, and warns once about one of more than 722 days', async () => {
    const { viewType, customDays } = useCalendarState()
    viewType.value = 'list'
    await vi.waitFor(() => expect(calendarApi(app).view.type).toBe('listWeek'))
    // The toasts with the warning (their words are also in the announcement, not counted).
    const warnings = () =>
      [...document.querySelectorAll('[role="region"] div')].filter(
        (element) => element.children.length === 0 && element.textContent === 'Long range',
      ).length
    choosePeriod('custom')
    await vi.waitFor(() => expect(calendarApi(app).view.type).toBe('listCustom'))

    // 722 days, from 1 Jan 2026 to 23 Dec 2027: shown without a word.
    typeDate(rangeField('range-from'), '2026-01-01')
    typeDate(rangeField('range-to'), '2027-12-23')
    pressEnter(rangeField('range-to'))
    await vi.waitFor(() => expect(customDays.value).toBe(722))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(warnings()).toBe(0)

    // A day more: shown as well, with the warning that names its length.
    typeDate(rangeField('range-to'), '2027-12-24')
    pressEnter(rangeField('range-to'))
    await vi.waitFor(() => expect(customDays.value).toBe(723))
    await vi.waitFor(() => expect(warnings()).toBe(1))
    expect(document.body.textContent).toContain('723 days can take a while to load')
    expect(rangeField('range-to').getAttribute('aria-invalid')).not.toBe('true')

    // The same dates again, after the pause and on leaving: no second warning.
    await new Promise((resolve) => setTimeout(resolve, 1000))
    rangeField('range-to').dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(warnings()).toBe(1)
  })

  it('opens a day from the day number in the month view', async () => {
    const { viewType, anchorDate } = useCalendarState()
    anchorDate.value = Temporal.PlainDate.from('2026-10-15')
    viewType.value = 'month'
    await vi.waitFor(() => expect(calendarApi(app).view.type).toBe('dayGridMonth'))

    // The month grid starts on Monday 28 September.
    const firstDay = document.querySelector<HTMLElement>('[role="link"]')!
    firstDay.click()
    await vi.waitFor(() => expect(viewType.value).toBe('day'))
    expect(anchorDate.value.toString()).toBe('2026-09-28')
    await vi.waitFor(() => {
      const api = calendarApi(app)
      expect(api.view.type).toBe('timeGridDay')
      expect(api.formatIso(api.getDate(), true)).toBe('2026-09-28')
    })
  })

  it('draws blocked events as Busy with their resource and gives every entry an accessible name', () => {
    const blocked = document.querySelector('.app-evt-blocked')
    expect(blocked?.textContent).toContain('Busy (Van)')
    // never who booked it
    expect(blocked?.textContent).not.toMatch(/Sales/)
    for (const entry of entries()) {
      expect(entry.getAttribute('role')).toBe('button')
      expect(entry.querySelector('.sr-only')?.textContent?.length).toBeGreaterThan(0)
    }
  })

  it('opens the event sheet on a click and nothing is draggable', async () => {
    const { selectedEventId } = useCalendarState()
    expect(document.querySelector('.fc-draggable, [draggable="true"]')).toBeNull()

    entryNamed('Standup')!.click()
    await vi.waitFor(() => expect(selectedEventId.value).toBe('evt-standup'))
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    expect(dialog()!.textContent).toContain('Standup')
    expect(dialog()!.textContent).toContain('Video call')
    expect(dialog()!.textContent).toContain('Personal')
    expect(dialog()!.textContent).toContain('09:00 – 09:15')
    expect(dialogButton('Edit')).toBeDefined()
    expect(dialogButton('Delete')).toBeDefined()
  })
})

// Firefox copies the page for paper straight after `beforeprint`, before Vue or anything else
// waiting for a microtask runs: what is printed has to be drawn while the event is dispatched.
describe('printing', () => {
  afterEach(() => {
    window.dispatchEvent(new Event('afterprint'))
    document.documentElement.classList.remove('dark', 'light')
    useColorMode().preference = 'system'
  })

  it('draws the print layout with every entry and the light scheme during beforeprint', async () => {
    useColorMode().preference = 'dark'
    const calendarRoot = () => document.querySelector('[data-color-scheme]')
    await vi.waitFor(() => expect(calendarRoot()?.getAttribute('data-color-scheme')).toBe('dark'))
    // The colour mode module sets this class in the browser; its test stand-in does not.
    document.documentElement.classList.add('dark')

    window.dispatchEvent(new Event('beforeprint'))

    // No await in between: this is what the browser prints.
    expect(calendarRoot()?.getAttribute('data-color-scheme')).toBe('light')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(entries().length).toBeGreaterThan(0)
    for (const entry of entries()) {
      expect(entry.querySelector('.sr-only')?.textContent?.length).toBeGreaterThan(0)
    }
    expect(entryNamed('Standup')).toBeDefined()
  })
})

describe('event sheet', () => {
  it('closes on Escape and returns the focus to the clicked entry', async () => {
    const { selectedEventId } = useCalendarState()
    const entry = entryNamed('Standup')!
    entry.focus()
    entry.click()
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    expect(dialog()!.contains(document.activeElement)).toBe(true)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await vi.waitFor(() => expect(selectedEventId.value).toBeNull())
    await vi.waitFor(() => expect(document.activeElement).toBe(entry))
  })

  it('shows only Busy, the time and the resource for a blocked event, without Edit and Delete', async () => {
    const { selectEvent } = useCalendarState()
    selectEvent('evt-van-blocked')
    await vi.waitFor(() => expect(dialog()).not.toBeNull())

    const text = dialog()!.textContent ?? ''
    expect(text).toContain('Busy (Van)')
    expect(text).toContain('All day')
    expect(text).toContain('Resource')
    expect(text).toContain('Garage')
    expect(text).not.toMatch(/Sales|Booked|Calendar|Status/)
    expect(dialogButton('Edit')).toBeUndefined()
    expect(dialogButton('Delete')).toBeUndefined()
  })

  it('names the resource of a booking', async () => {
    const { selectEvent } = useCalendarState()
    selectEvent('evt-room-a-booking')
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    expect(dialog()!.textContent).toContain('Room A')
    expect(dialog()!.textContent).toContain('Design workshop')
  })

  it('says that editing arrives with the real calendar service', async () => {
    const { selectEvent, selectedEventId } = useCalendarState()
    selectEvent('evt-standup')
    await vi.waitFor(() => expect(dialogButton('Edit')).toBeDefined())

    dialogButton('Edit')!.click()
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain('Editing arrives with the real calendar service'),
    )
    expect(selectedEventId.value).toBe('evt-standup')

    dialogButton('Delete')!.click()
    expect(selectedEventId.value).toBe('evt-standup')
  })
})

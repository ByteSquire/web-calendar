/**
 * Search for events (FR-34), the state of the search dialog (SearchDialog.vue). It searches what
 * the calendar would show: the calendars switched on, with the filters and categories in use, in a
 * range of dates around today (utils/event-search.ts). On live data the events of that range are
 * read once when the dialog opens or the range changes (`useLiveRangeReader`), then every query is
 * matched in the page while it is typed; in demo mode the events in memory are searched.
 * Choosing a result shows its date in the view type that is shown, and opens it once it is loaded.
 */
import { Temporal } from 'temporal-polyfill'
import type { CalendarEvent } from '../../shared/types/calendar'
import { useLiveRangeReader } from '~/composables/useLiveCalendar'
import { browserStore } from '~/utils/browser-store'
import { eventsInRange } from '~/utils/calendar-state'
import {
  checkSearchRange,
  defaultSearchRange,
  groupSearchResults,
  matchesSearch,
  readSearchRange,
  searchWords,
  searchableText,
  writeSearchRange,
  type SearchRange,
} from '~/utils/event-search'
import { t } from '~/utils/i18n'

/** How long a chosen result may take to arrive in the calendar before the person is told. */
const OPEN_TIMEOUT_MS = 10_000

export function useEventSearchOpen() {
  return useState<boolean>('event-search-open', () => false)
}

export function useEventSearch() {
  const state = useCalendarState()
  const open = useEventSearchOpen()
  const readRange = useLiveRangeReader()
  const displayTimeZone = useDisplayTimeZone()
  const toast = useToast()
  const route = useRoute()

  const query = ref('')
  const range = ref<SearchRange>(readSearchRange(browserStore(), state.currentDay()))
  const rangeProblem = computed(() => checkSearchRange(range.value))
  const isDefaultRange = computed(() => {
    const fallback = defaultSearchRange(state.currentDay())
    return range.value.from.equals(fallback.from) && range.value.to.equals(fallback.to)
  })

  const loading = ref(false)
  const loaded = ref<CalendarEvent[]>([])
  /** The calendars of the range that could not be read: name and why. */
  const failed = ref<{ name: string; error: string }[]>([])
  let generation = 0

  /** Reads the events of the range (live data); a newer read or a closed dialog wins. */
  async function load() {
    const mine = ++generation
    if (rangeProblem.value !== null) {
      loaded.value = []
      failed.value = []
      return
    }
    if (!readRange) {
      // Demo mode: the events in memory, in the range.
      loaded.value = eventsInRange(state.events.value, {
        start: range.value.from,
        end: range.value.to.add({ days: 1 }),
      })
      failed.value = []
      return
    }
    loading.value = true
    try {
      const read = await readRange({
        start: range.value.from,
        end: range.value.to.add({ days: 1 }),
      })
      if (mine !== generation) return
      loaded.value = read.events
      failed.value = read.failed.map((item) => ({
        name: state.calendarById.value.get(item.calendarId)?.name ?? item.calendarId,
        error: item.error,
      }))
    } catch (cause) {
      if (mine !== generation) return
      console.error('Search could not read the calendars', cause)
      loaded.value = []
      failed.value = [{ name: t('All calendars'), error: t('They could not be read.') }]
    } finally {
      if (mine === generation) loading.value = false
    }
  }

  const results = computed(() => {
    const words = searchWords(query.value)
    if (words.length === 0) return []
    const categoryName = (id: string) => state.categoryById.value.get(id)?.name ?? ''
    const shown = state
      .shownOf(loaded.value)
      .filter((event) =>
        matchesSearch(searchableText(event, event.categoryIds.map(categoryName)), words),
      )
    const now = Temporal.Now.plainDateTimeISO(displayTimeZone.value).toString().slice(0, 16)
    return groupSearchResults(shown, now)
  })

  /** Changes the range, keeps it in this browser and reads again. */
  function setRange(next: SearchRange) {
    range.value = next
    if (checkSearchRange(next) === null) writeSearchRange(browserStore(), state.currentDay(), next)
    void load()
  }

  function resetRange() {
    writeSearchRange(browserStore(), state.currentDay(), null)
    range.value = defaultSearchRange(state.currentDay())
    void load()
  }

  /**
   * Shows the date of `event` and opens it as soon as the calendar has loaded it; from another
   * page (Settings, Groups) it goes to the calendar first.
   */
  async function choose(event: CalendarEvent) {
    open.value = false
    if (route.path !== '/') await navigateTo('/')
    state.goToDate(Temporal.PlainDate.from(event.start.slice(0, 10)))
    const present = () => state.events.value.some((item) => item.id === event.id)
    if (present()) {
      state.selectEvent(event.id)
      return
    }
    const timer = setTimeout(() => {
      stop()
      toast.add({
        title: t('The event could not be opened'),
        description: t('Its date is shown; it may have changed since the search.'),
        icon: 'i-lucide-triangle-alert',
        color: 'warning',
      })
    }, OPEN_TIMEOUT_MS)
    const stop = watch(state.events, () => {
      if (!present()) return
      clearTimeout(timer)
      stop()
      state.selectEvent(event.id)
    })
  }

  /** A new search each time the dialog opens: the query is kept, the events are read again. */
  watch(
    open,
    (isOpen) => {
      if (isOpen) void load()
      else generation++
    },
    { immediate: true },
  )

  return {
    open,
    query,
    range,
    rangeProblem,
    isDefaultRange,
    loading,
    failed,
    results,
    setRange,
    resetRange,
    choose,
  }
}

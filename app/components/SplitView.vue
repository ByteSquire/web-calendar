<!--
  Split view (FR-6): every visible calendar with events in the period gets its own band, as one
  row of a FullCalendar resource timeline (SplitTimeline). Empty calendars are already left out
  by `splitBands`. The date, the period and the bands come from the shared calendar state; the
  top bar's prev/today/next move the timeline, and the span switcher below sets `splitSpan`.
  "Swap rows and columns" beside the period buttons shows the calendars as columns with a row
  per day instead (SplitColumns, `splitOrientation`); the screen and the paper show the same.
  The main area scrolls, not this component.
-->
<template>
  <section
    class="split-view flex flex-col"
    :class="columns ? 'h-full' : 'min-h-full'"
    :aria-label="t('Split view, {range}', { range: rangeLabel })"
  >
    <PeriodSwitcher v-model="splitSpan" :spans="SPLIT_SPANS">
      <!-- Below 1024 px only the icon shows, so the buttons keep to one row on a phone held sideways. -->
      <UButton
        icon="i-lucide-arrow-right-left"
        :color="columns ? 'primary' : 'neutral'"
        :variant="columns ? 'solid' : 'outline'"
        :aria-pressed="columns"
        :aria-label="t('Swap rows and columns')"
        :title="t('Swap rows and columns')"
        @click="splitOrientation = columns ? 'rows' : 'columns'"
      >
        <span class="hidden lg:inline">{{ t('Swap rows and columns') }}</span>
      </UButton>
      <!-- What the rows are grouped by; the columns (calendars side by side) have no groups. An
           icon below lg, as the swap button, with the choice still read out. -->
      <USelect
        v-if="!columns"
        :model-value="grouping"
        :items="groupingItems"
        :aria-label="t('Group calendars')"
        icon="i-lucide-group"
        class="lg:min-w-36"
        :ui="{ base: 'min-h-11', value: 'sr-only lg:not-sr-only', item: 'min-h-11 items-center' }"
        @update:model-value="setGrouping($event as SplitGrouping)"
      />
    </PeriodSwitcher>

    <SplitColumns
      v-if="splitBands.length > 0 && columns"
      class="flex-1"
      :bands="splitBands"
      :range="visibleRange"
      :scheme="scheme"
      :today="today"
      :category-by-id="categoryColorsShown ? categoryById : undefined"
      @select="selectEvent"
      @create="openAddEvent"
    />
    <SplitTimeline
      v-else-if="splitBands.length > 0"
      :bands="splitBands"
      :date="anchorDate.toString()"
      :span="splitSpan"
      :custom-days="customDays"
      :scheme="scheme"
      :time-zone="timeZone"
      :category-by-id="categoryColorsShown ? categoryById : undefined"
      :draggable="draggable"
      :groups="groups"
      @select="selectEvent"
      @create="openAddEvent"
      @move="onMoved"
    />
    <div
      v-else
      role="status"
      class="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center"
    >
      <UIcon name="i-lucide-calendar-x" class="size-8 text-muted" aria-hidden="true" />
      <p class="text-highlighted">
        {{ t('No events for the selected calendars in this period') }}
      </p>
      <p class="text-sm text-muted">
        {{ t('Select more calendars in the sidebar, change the filters or move to another date.') }}
      </p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { Temporal } from 'temporal-polyfill'
import { SPLIT_SPANS } from '~/utils/calendar-state'
import { t, tv } from '~/utils/i18n'
import {
  SPLIT_GROUPINGS,
  SPLIT_GROUPING_LABELS,
  bandGroups,
  type SplitGrouping,
} from '~/utils/split-groups'
import { splitColorScheme } from '~/utils/split-view'
import type { DroppedTimes } from '~/utils/writes/move'

const {
  anchorDate,
  categoryById,
  customDays,
  openAddEvent,
  rangeLabel,
  selectEvent,
  splitBands,
  splitOrientation,
  splitSpan,
  visibleRange,
  views,
  isSidebarHidden,
} = useCalendarState()
// Calendars as columns and days as rows (SplitColumns), or the timeline with a row per calendar.
const columns = computed(() => splitOrientation.value === 'columns')
// "Category colours on events" (the ⋮ menu): the timeline draws a dot per category, as CalendarMain.
const { shown: categoryColorsShown } = useCategoryColorsOnEvents()
const timeZone = useDisplayTimeZone()
const today = computed(() => Temporal.Now.plainDateISO(timeZone.value))
const colorMode = useColorMode()
const scheme = computed(() => splitColorScheme(colorMode.value))

// Grouping the rows (utils/split-groups.ts): kept in this browser; by view, the views of the
// sidebar in its order, without the hidden ones.
const { grouping, set: setGrouping } = useSplitGrouping()
const groupingItems = computed(() =>
  SPLIT_GROUPINGS.map((value) => ({ value, label: tv(SPLIT_GROUPING_LABELS[value]) })),
)
const groups = computed(() =>
  bandGroups(
    grouping.value,
    splitBands.value.map((band) => band.calendar),
    { views: views.value, isViewHidden: (id) => isSidebarHidden('view', id) },
  ),
)

// Dragging an entry along its row to another time (FR-36): with a mouse or a trackpad, for the
// entries that may be edited, not while a move is being saved (composables/useEventMove.ts).
const finePointer = useFinePointer()
const { mayMove, move, saving } = useEventMove()
const eventsById = computed(
  () => new Map(splitBands.value.flatMap((band) => band.events).map((event) => [event.id, event])),
)
const draggable = computed(() => {
  if (!finePointer.value || saving.value) return undefined
  return (eventId: string) => {
    const event = eventsById.value.get(eventId)
    return !!event && mayMove(event)
  }
})

function onMoved(eventId: string, dropped: DroppedTimes, revert: () => void) {
  const event = eventsById.value.get(eventId)
  if (event) move(event, dropped, revert)
  else revert()
}
</script>

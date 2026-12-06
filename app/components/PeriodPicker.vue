<!--
  The shown period as a button that opens a month calendar (the date picker): a date chosen there
  shows the period that holds it, in the view type that is shown. It sits where the period's title
  was, so it adds no element to the top bar: in DateNav from 1024 px, in the top bar's first row
  below that (`compact`, a smaller label that may use two lines, without the chevron below 400 px,
  where the label needs the room). The button is outlined like the buttons beside it, so it reads
  as something to press.

  The label is also announced when the period changes: a polite live region of its own beside the
  button (a button that is a live region would announce its whole name on every change). The caller
  hides one of the two copies with CSS, and a hidden live region says nothing.
  The calendar is Nuxt UI's (Reka UI): arrow keys move between days, Page Up and Down between
  months, Enter chooses; the week starts on Monday; its labels follow the app's language (app.vue).
  Back closes it, as it closes the other pop-ups. A tap beside it lands on a transparent layer
  behind it that closes it and swallows the rest of the tap, so nothing under it reacts (a modal
  pop-up would do that by turning the page's pointer events off, but then iPhone Safari sends no
  click to close it). It is never taller than the room below or above the button (on a phone held
  sideways its days scroll inside it) and fits a 320 px screen, its days still 44 px.
-->
<template>
  <!-- No display class here: the caller shows one copy and hides the other with its own. -->
  <div class="min-w-0">
    <span class="sr-only" aria-live="polite" aria-atomic="true">{{ rangeLabel }}</span>
    <!-- Behind the calendar while it is open: a tap beside it lands here, closes it and ends
         there, so nothing under it reacts (the page's own controls never see that tap). -->
    <Teleport to="body">
      <div
        v-if="open"
        class="fixed inset-0 z-40 cursor-default"
        aria-hidden="true"
        data-period-picker-shield
        @pointerdown="closeFromBeside"
      />
    </Teleport>
    <UPopover
      v-model:open="open"
      :content="contentProps"
      :ui="{
        content:
          'z-50 max-h-(--reka-popover-content-available-height) max-w-[calc(100vw-0.5rem)] overflow-y-auto',
      }"
    >
      <UButton
        color="neutral"
        variant="outline"
        trailing-icon="i-lucide-chevron-down"
        :ui="{ trailingIcon: compact ? 'hidden min-[400px]:inline-flex' : '' }"
        :aria-label="t('{period}, choose a date', { period: rangeLabel })"
        :class="compact ? 'min-w-0 px-2' : 'min-w-44 font-semibold'"
        data-period-picker
      >
        <span
          :class="
            compact
              ? 'line-clamp-2 min-w-0 text-start text-sm leading-tight whitespace-normal sm:line-clamp-none sm:truncate sm:text-base sm:whitespace-nowrap'
              : 'whitespace-nowrap'
          "
          >{{ rangeLabel }}</span
        >
      </UButton>
      <template #content>
        <UCalendar
          :model-value="shownDate"
          :week-starts-on="1"
          :locale="intlLocale()"
          initial-focus
          class="p-0.5"
          :ui="{ cell: 'p-0', cellTrigger: 'size-11', headCell: 'w-11' }"
          :view-control="{ ui: { base: 'min-w-0 px-1', label: 'truncate' } }"
          @update:model-value="choose"
        />
      </template>
    </UPopover>
  </div>
</template>

<script setup lang="ts">
import { CalendarDate, type DateValue } from '@internationalized/date'
import { Temporal } from 'temporal-polyfill'
import { intlLocale, t } from '~/utils/i18n'
import { endMenuGesture } from '~/utils/menu-select'

defineProps<{
  /** The top bar's first row below 1024 px: a smaller label on up to two lines. */
  compact?: boolean
}>()

const { anchorDate, rangeLabel, goToDate } = useCalendarState()
const open = ref(false)
useBackDismiss(open, () => {
  open.value = false
})

// The date the calendar opens on and marks: the one the shown period was moved to.
const shownDate = computed(
  () => new CalendarDate(anchorDate.value.year, anchorDate.value.month, anchorDate.value.day),
)

// The pop-up is a dialog: it is named. Its props type does not list the attribute, which Reka UI
// passes on to the element all the same.
const contentProps = computed(() => ({
  align: 'start' as const,
  // Seven 44 px days and 2 px around them fit a 320 px screen with 4 px to spare at each side. The
  // width is capped by the screen, not by the room beside the button: the pop-up shifts to fit.
  collisionPadding: 4,
  onOpenAutoFocus: keepCalendarFocus,
  'aria-label': t('Choose a date'),
}))

/**
 * A tap or click beside the calendar: it closes, and the rest of the gesture (the mouse events and
 * the click a browser sends after a pointer goes down) is swallowed, so it reaches nothing.
 */
function closeFromBeside(event: PointerEvent) {
  event.preventDefault()
  endMenuGesture()
  open.value = false
}

/** The calendar puts the focus on the marked day itself (`initial-focus`), not on its first button. */
function keepCalendarFocus(event: Event) {
  event.preventDefault()
}

function choose(value: unknown) {
  // A single date: the calendar is not in range or multiple mode, but its event says it could be.
  if (!value || typeof value !== 'object' || !('year' in value)) return
  const date = value as DateValue
  goToDate(Temporal.PlainDate.from({ year: date.year, month: date.month, day: date.day }))
  open.value = false
}
</script>

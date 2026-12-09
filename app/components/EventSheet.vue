<!--
  Event details sheet: a bottom sheet on phones, a centered window (like "Add event") on desktop.
  Open while `selectedEventId` is set; closing (Escape, the close button, the backdrop) clears it.
  A repeating event says so, with its rule in words and its next occurrence (design §7
  "Recurrence"). Blocked events show "Busy" and the time only. On live data Edit and Delete open the dialogs of
  EventWriteDialogs (for events the viewer may change; otherwise the buttons are disabled and the
  reason is written next to them). In the demo they are visible buttons that say that editing
  arrives with the real calendar service.
-->
<template>
  <component
    :is="isDesktop ? UModal : USlideover"
    v-bind="isDesktop ? {} : { side: 'bottom' }"
    :open="selectedEvent !== null"
    :title="shown?.title"
    :description="whenText"
    :transition="!reducedMotion"
    :content="{ onOpenAutoFocus: markScrollers, onCloseAutoFocus: restoreFocus }"
    :ui="{ content: isDesktop ? '' : 'max-h-[85dvh] rounded-t-xl', body: 'overscroll-contain' }"
    @update:open="onOpenChange"
  >
    <template #body>
      <dl v-if="shown" class="flex flex-col gap-5">
        <EventDetailRow icon="i-lucide-clock" :label="t('When')">
          <p>{{ shown.when.date }}</p>
          <p>
            {{ shown.when.time }}
            <span v-if="!shown.allDay" class="text-muted">({{ timeZone }})</span>
          </p>
          <p v-if="shown.orgWhen" class="text-muted text-sm">
            {{
              t('Organization time ({zone}): {date}, {time}', {
                zone: orgTimeZone,
                date: shown.orgWhen.date,
                time: shown.orgWhen.time,
              })
            }}
          </p>
        </EventDetailRow>

        <EventDetailRow v-if="shown.repeat" icon="i-lucide-repeat" :label="t('Repeat')">
          <p>{{ shown.repeat.rule }}</p>
          <p v-if="shown.repeat.next" class="text-muted">
            {{ t('Next: {when}', { when: shown.repeat.next }) }}
          </p>
        </EventDetailRow>

        <EventDetailRow v-if="shown.calendar" icon="i-lucide-calendar" :label="t('Calendar')">
          <span class="inline-flex items-center gap-2">
            <span
              class="size-3 shrink-0 rounded-full"
              :style="{ backgroundColor: shown.calendar.color }"
              aria-hidden="true"
            />
            {{ shown.calendar.name }}
          </span>
        </EventDetailRow>

        <EventDetailRow v-if="shown.location" icon="i-lucide-map-pin" :label="t('Location')">
          {{ shown.location }}
        </EventDetailRow>

        <EventDetailRow v-if="shown.organizer" icon="i-lucide-user-round" :label="t('Organizer')">
          {{ shown.organizer }}
        </EventDetailRow>

        <EventDetailRow
          v-if="shown.resource"
          :icon="resourceIconName(shown.resource.type)"
          :label="t('Resource')"
        >
          <p>{{ shown.resource.name }}</p>
          <p v-if="shown.resource.location" class="text-muted">{{ shown.resource.location }}</p>
          <p v-if="shown.bookedBy" class="text-muted">
            {{ t('Booked by {name}', { name: shown.bookedBy }) }}
          </p>
        </EventDetailRow>

        <EventDetailRow v-if="shown.description" icon="i-lucide-text" :label="t('Description')">
          <p class="whitespace-pre-line">{{ shown.description }}</p>
        </EventDetailRow>

        <EventDetailRow v-if="shown.categories.length" icon="i-lucide-tag" :label="t('Categories')">
          <ul class="flex flex-wrap gap-2">
            <li
              v-for="category in shown.categories"
              :key="category.id"
              class="inline-flex items-center gap-1.5 rounded-full bg-elevated px-2.5 py-1 text-sm"
            >
              <span
                class="size-2.5 shrink-0 rounded-full"
                :style="{ backgroundColor: category.color }"
                aria-hidden="true"
              />
              {{ category.name }}
            </li>
          </ul>
        </EventDetailRow>

        <EventDetailRow v-if="!shown.blocked" icon="i-lucide-circle-check" :label="t('Status')">
          <UBadge :label="shown.statusLabel" color="neutral" variant="subtle" size="lg" />
        </EventDetailRow>
      </dl>
    </template>

    <template v-if="shown && !shown.blocked && !linkView" #footer>
      <div class="flex w-full flex-col gap-2">
        <p v-if="!canWrite" id="event-write-reason" class="text-sm text-muted">
          {{ writeReason }}
        </p>
        <div class="flex w-full gap-2 sm:justify-end">
          <UButton
            :label="t('Edit')"
            icon="i-lucide-pencil"
            color="neutral"
            variant="outline"
            size="lg"
            class="flex-1 sm:flex-none"
            :disabled="!canWrite"
            :aria-describedby="canWrite ? undefined : 'event-write-reason'"
            @click="onEdit"
          />
          <UButton
            :label="t('Delete')"
            icon="i-lucide-trash-2"
            color="neutral"
            variant="outline"
            size="lg"
            class="flex-1 text-red-700 sm:flex-none dark:text-red-400"
            :disabled="!canWrite"
            :aria-describedby="canWrite ? undefined : 'event-write-reason'"
            @click="onDelete"
          />
        </div>
      </div>
    </template>
  </component>
  <EventWriteDialogs ref="dialogs" @done="selectEvent(null)" />
</template>

<script setup lang="ts">
import { UModal, USlideover } from '#components'
import type { CalendarEvent } from '../../shared/types/calendar'
import { t } from '~/utils/i18n'
import { resourceIconName } from '~/utils/calendar-icons'
import { buildEventDetails, type EventDetails } from '~/utils/event-display'
import { keepFocusOffControlsOnTouch, pickFocusTarget } from '~/utils/focus'
import { makeScrollersFocusable } from '~/utils/scroll-a11y'
import { eventWriteAccess } from '~/utils/writes/rules'

const {
  selectedEvent,
  selectedEventId,
  selectEvent,
  calendarById,
  categoryById,
  resourceById,
  events,
} = useCalendarState()
useBackDismiss(
  computed(() => selectedEvent.value !== null),
  () => selectEvent(null),
)
const timeZone = useDisplayTimeZone()
const orgTimeZone = useOrgTimeZone()
const isDesktop = useIsDesktop()
const toast = useToast()
const { live } = useEventWrites()
// The page of a calendar link is read-only: no Edit, no Delete.
const linkView = useCalendarLinkView()
const dialogs = useTemplateRef('dialogs')

const details = computed(() =>
  selectedEvent.value
    ? buildEventDetails(
        selectedEvent.value,
        {
          calendarById: calendarById.value,
          categoryById: categoryById.value,
          resourceById: resourceById.value,
          events: events.value,
        },
        { display: timeZone.value, org: orgTimeZone.value },
      )
    : null,
)

// Keep showing the last event while the sheet slides out, instead of an empty panel.
const shown = ref<EventDetails | null>(details.value)
const lastEvent = ref<CalendarEvent | null>(selectedEvent.value)
watch(details, (value) => {
  if (value) shown.value = value
})
watch(selectedEvent, (value) => {
  if (value) lastEvent.value = value
})

// Demo: the buttons stay available and say so. Live: only for events the viewer may change.
const access = computed(() =>
  live.value && lastEvent.value
    ? eventWriteAccess(lastEvent.value, calendarById.value)
    : ({ allowed: true } as const),
)
const canWrite = computed(() => access.value.allowed)
const writeReason = computed(() => (access.value.allowed ? '' : access.value.reason))

const whenText = computed(() =>
  shown.value ? `${shown.value.when.date}, ${shown.value.when.time}` : undefined,
)

const reducedMotion = ref(false)
let reducedMotionQuery: MediaQueryList | undefined
const updateReducedMotion = (event: MediaQueryListEvent) => {
  reducedMotion.value = event.matches
}

onMounted(() => {
  reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
  reducedMotion.value = reducedMotionQuery.matches
  reducedMotionQuery.addEventListener('change', updateReducedMotion)
})

onBeforeUnmount(() => reducedMotionQuery?.removeEventListener('change', updateReducedMotion))

// The sheet has no trigger element, so Reka UI cannot restore focus by itself. Remember the
// element that was active when the event was selected (the clicked entry), synchronously, before
// the sheet moves focus. If FullCalendar re-rendered that entry meanwhile, the calendar container
// (tabindex -1 in CalendarMain) takes the focus instead.
let opener: HTMLElement | null = null

watch(
  selectedEventId,
  (id, previous) => {
    if (id && !previous) {
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    }
  },
  { flush: 'sync' },
)

function restoreFocus(event: Event) {
  event.preventDefault()
  pickFocusTarget(opener, document.querySelector<HTMLElement>('[data-calendar-main]'))?.focus()
  opener = null
}

// The body scrolls when the details are taller than a phone sheet: give it a tab stop.
function markScrollers(event: Event) {
  keepFocusOffControlsOnTouch(event)
  const content = event.target
  if (content instanceof HTMLElement) requestAnimationFrame(() => makeScrollersFocusable(content))
}

function onOpenChange(open: boolean) {
  if (!open) selectEvent(null)
}

function onEdit() {
  if (!live.value || !lastEvent.value) return showNotAvailable()
  dialogs.value?.startEdit(lastEvent.value)
}

function onDelete() {
  if (!live.value || !lastEvent.value) return showNotAvailable()
  dialogs.value?.startDelete(lastEvent.value)
}

function showNotAvailable() {
  toast.add({
    title: t('Editing arrives with the real calendar service'),
    description: t('Events are read-only in this preview.'),
    icon: 'i-lucide-info',
    color: 'neutral',
  })
}
</script>

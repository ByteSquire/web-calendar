<!--
  The fields of the event dialogs, shared by "Add event" (create) and "Edit": title, calendar (in
  Edit a choice when the event can move to another calendar, else shown with the reason),
  then the start and end with "All day" in a region that folds away, then, on live data, for a
  new event the repeat rule, for an existing one the status and the categories, and a second
  region that folds away with the location, the organizer and the description. The parent owns the form (v-model) and the validation messages; the model and
  its rules are in app/utils/writes/event-form.ts.

  Without `extended` (the in-memory demo) there is no repeat rule, status or categories: the five
  fields of the Phase 1 dialog and the details (the demo keeps a location and a description).
  A region that holds an error is opened by `revealErrors`, which the parent calls on a failed
  submit before it moves the focus to the first invalid field.
-->
<template>
  <div class="flex flex-col gap-4">
    <UFormField :label="t('Title')" name="title" required :error="errors.title">
      <UInput
        ref="titleInput"
        :model-value="form.title"
        required
        class="w-full"
        @update:model-value="patch({ title: text($event) })"
      />
    </UFormField>

    <UFormField
      v-if="mode === 'create' || movable"
      :label="t('Calendar')"
      name="calendarId"
      required
      :error="errors.calendarId"
    >
      <USelect
        :model-value="form.calendarId"
        :items="calendarItems"
        :placeholder="t('Choose a calendar')"
        required
        class="w-full"
        :ui="SELECT_UI"
        @update:model-value="patch({ calendarId: text($event) })"
      >
        <template #leading>
          <span
            v-if="selectedCalendar"
            class="size-3 rounded-full"
            :style="{ backgroundColor: selectedCalendar.color }"
            aria-hidden="true"
          />
        </template>
        <template #item-leading="{ item }">
          <span
            class="size-3 shrink-0 rounded-full"
            :style="{ backgroundColor: item.color }"
            aria-hidden="true"
          />
        </template>
      </USelect>
    </UFormField>
    <!-- An event that cannot move (one occurrence of a series) shows its calendar as a select that
         is plainly switched off, and says why under it. -->
    <UFormField v-else :label="t('Calendar')" name="calendarId" :help="calendarNote || undefined">
      <USelect
        :model-value="form.calendarId"
        :items="fixedCalendarItems"
        disabled
        class="w-full"
        :ui="SELECT_UI"
      >
        <template #leading>
          <span
            v-if="selectedCalendar"
            class="size-3 rounded-full"
            :style="{ backgroundColor: selectedCalendar.color }"
            aria-hidden="true"
          />
        </template>
      </USelect>
      <template v-if="calendarNote" #help>
        <span class="flex items-start gap-1.5 text-default">
          <UIcon name="i-lucide-info" class="mt-0.5 size-4 shrink-0 text-info" aria-hidden="true" />
          {{ calendarNote }}
        </span>
      </template>
    </UFormField>

    <FormRegion v-model:open="whenOpen" :title="t('Start and end')" :summary="whenSummary(form)">
      <USwitch
        :model-value="form.allDay"
        :label="t('All day')"
        class="min-h-11 items-center"
        :ui="{
          // The switch is small; the pseudo-element grows its hit area to 44 px.
          base: 'relative before:absolute before:-inset-x-2 before:-inset-y-3',
          label: 'flex min-h-11 cursor-pointer items-center',
        }"
        @update:model-value="onAllDayChange"
      />

      <!-- Keyed by the input type: the browser drops a value that does not fit a new type. -->
      <UFormField
        :label="form.allDay ? t('Start date') : t('Start')"
        name="start"
        required
        :error="errors.start"
      >
        <UInput
          :key="inputType"
          :type="inputType"
          :model-value="form.start"
          required
          class="w-full"
          @update:model-value="onStartChange"
        />
      </UFormField>

      <UFormField
        :label="form.allDay ? t('End date') : t('End')"
        name="end"
        required
        :error="errors.end"
        :help="
          extended && !form.allDay
            ? t('Times are in your time zone ({zone}).', { zone: timeZone })
            : undefined
        "
      >
        <UInput
          :key="inputType"
          :model-value="form.end"
          :type="inputType"
          required
          class="w-full"
          @update:model-value="patch({ end: text($event) })"
        />
      </UFormField>
    </FormRegion>

    <template v-if="extended && mode === 'create'">
      <UFormField
        :label="t('Repeat')"
        name="repeat"
        :help="
          monthlyDayWarning
            ? t('Months without a day {day} are skipped.', { day: startDay })
            : undefined
        "
      >
        <USelect
          :model-value="form.repeat"
          :items="repeatItems"
          class="w-full"
          :ui="SELECT_UI"
          @update:model-value="patch({ repeat: $event as RepeatKind })"
        />
      </UFormField>

      <template v-if="form.repeat !== 'none'">
        <UFormField :label="t('Ends')" name="repeatEnds">
          <USelect
            :model-value="form.repeatEnds"
            :items="repeatEndsItems"
            class="w-full"
            :ui="SELECT_UI"
            @update:model-value="patch({ repeatEnds: $event as RepeatEnds })"
          />
        </UFormField>

        <UFormField
          v-if="form.repeatEnds === 'on'"
          :label="t('Last day of the repeat')"
          name="repeatUntil"
          required
          :error="errors.repeatUntil"
        >
          <UInput
            type="date"
            :model-value="form.repeatUntil"
            required
            class="w-full"
            @update:model-value="patch({ repeatUntil: text($event) })"
          />
        </UFormField>

        <UFormField
          v-if="form.repeatEnds === 'after'"
          :label="t('Number of times')"
          name="repeatCount"
          required
          :error="errors.repeatCount"
        >
          <UInput
            type="number"
            inputmode="numeric"
            min="1"
            :max="MAX_REPEAT_COUNT"
            :model-value="form.repeatCount"
            required
            class="w-full"
            @update:model-value="patch({ repeatCount: text($event) })"
          />
        </UFormField>
      </template>
    </template>

    <FormRegion v-model:open="detailsOpen" :title="t('Details')" :summary="detailsSummary">
      <UFormField :label="t('Location')" name="location">
        <UInput
          :model-value="form.location"
          class="w-full"
          @update:model-value="patch({ location: text($event) })"
        />
      </UFormField>

      <!-- Any name may be typed; the people who signed in once are offered as the person types. -->
      <UFormField :label="t('Organizer')" name="organizer" :error="errors.organizer">
        <UInput
          :model-value="form.organizer"
          :maxlength="MAX_ORGANIZER_LENGTH"
          autocomplete="off"
          :list="peopleListId"
          class="w-full"
          @update:model-value="patch({ organizer: text($event) })"
        />
        <datalist :id="peopleListId">
          <option v-for="name in peopleNames" :key="name" :value="name" />
        </datalist>
      </UFormField>

      <UFormField :label="t('Description')" name="description">
        <UTextarea
          :model-value="form.description"
          :rows="3"
          autoresize
          :maxrows="8"
          class="w-full"
          @update:model-value="patch({ description: text($event) })"
        />
      </UFormField>
    </FormRegion>

    <template v-if="extended && mode === 'edit'">
      <UFormField :label="t('Status')" name="status">
        <USelect
          :model-value="form.status"
          :items="statusItems"
          class="w-full"
          :ui="SELECT_UI"
          @update:model-value="patch({ status: $event as EventStatus })"
        />
      </UFormField>

      <UCheckboxGroup
        v-if="categoryOptions.length > 0"
        :model-value="form.categoryNames"
        :items="categoryOptions"
        :legend="t('Categories')"
        :ui="CHECKBOX_UI"
        @update:model-value="patch({ categoryNames: toNames($event) })"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import { Temporal } from 'temporal-polyfill'
import { t, tv } from '~/utils/i18n'
import type { EventStatus } from '../../shared/types/calendar'
import type { GroupPerson } from '~/utils/groups/model'
import { setQuickAddAllDay, setQuickAddStart } from '~/utils/quick-add'
import { whenSummary } from '~/utils/writes/when-summary'
import {
  MAX_ORGANIZER_LENGTH,
  MAX_REPEAT_COUNT,
  REPEAT_ENDS_LABELS,
  REPEAT_KINDS,
  REPEAT_LABELS,
  type EventForm,
  type EventFormErrors,
  type RepeatEnds,
  type RepeatKind,
} from '~/utils/writes/event-form'

const props = withDefaults(
  defineProps<{
    mode?: 'create' | 'edit'
    errors?: EventFormErrors
    /** Draw repeat (new), status and categories (existing): live data. */
    extended?: boolean
    /** The calendars a new event can go to, or an existing one can move to (`movable`). */
    calendars?: readonly { id: string; name: string; color: string }[]
    /** Edit: the calendar is a choice from `calendars`, so the event moves when it changes. */
    movable?: boolean
    /** The calendar of an existing event that cannot move (shown, not changeable). */
    calendarName?: string
    /** Why the calendar of an existing event cannot change; shown under it. */
    calendarNote?: string
    /** Names offered as categories; the event's own are kept even when they are not listed. */
    categoryNames?: readonly string[]
    /** The viewer's display zone, named in the help text of the times. */
    timeZone?: string
  }>(),
  {
    mode: 'create',
    errors: () => ({}),
    extended: false,
    calendars: () => [],
    movable: false,
    calendarName: '',
    calendarNote: '',
    categoryNames: () => [],
    timeZone: '',
  },
)

const form = defineModel<EventForm>({ required: true })
const titleInput = useTemplateRef('titleInput')

// The start and end are open to begin with (they are needed for every event); the details are open
// when the event already has a location or a description, so that nothing is hidden from view.
const whenOpen = ref(true)
const detailsOpen = ref(form.value.location !== '' || form.value.description !== '')
const detailsSummary = computed(() =>
  [form.value.location, form.value.organizer.trim(), form.value.description.split('\n')[0]]
    .filter((part) => part !== '')
    .join(' · '),
)

// The organizer's suggestions: on live data the people who signed in once (names only, as the
// group pages list them). Without them the field still takes any name.
const peopleListId = useId()
const peopleNames = ref<string[]>([])
if (props.extended) {
  const api = useAuthFetch()
  onMounted(async () => {
    try {
      const { people } = await api<{ people: GroupPerson[] }>('/api/people')
      const names = people.map((person) => person.name || person.username || '').filter(Boolean)
      peopleNames.value = [...new Set(names)].sort((a, b) => a.localeCompare(b))
    } catch {
      // Suggestions only: the field works without them.
    }
  })
}

const SELECT_UI = { base: 'min-h-11', item: 'min-h-11 items-center' }
// A row is a 44 px target in full: the checkbox's pseudo-element spreads over the whole row.
const CHECKBOX_UI = {
  item: 'min-h-11 items-center',
  base: 'before:absolute before:inset-0',
  fieldset: 'gap-1',
}
const statusItems = computed(() => [
  { label: t('Confirmed'), value: 'confirmed' },
  { label: t('Tentative'), value: 'tentative' },
  { label: t('Cancelled'), value: 'cancelled' },
])
const repeatItems = computed(() =>
  REPEAT_KINDS.map((kind) => ({ label: tv(REPEAT_LABELS[kind]), value: kind })),
)
const repeatEndsItems = computed(() =>
  (Object.keys(REPEAT_ENDS_LABELS) as RepeatEnds[]).map((kind) => ({
    label: tv(REPEAT_ENDS_LABELS[kind]),
    value: kind,
  })),
)

const calendarItems = computed(() =>
  props.calendars.map((calendar) => ({
    label: calendar.name,
    value: calendar.id,
    color: calendar.color,
  })),
)
// The calendar of an event that cannot move: its own name, as the one item of a switched-off select.
const fixedCalendarItems = computed(() => [
  { label: props.calendarName, value: form.value.calendarId },
])
const selectedCalendar = computed(() =>
  props.calendars.find((calendar) => calendar.id === form.value.calendarId),
)
const inputType = computed(() => (form.value.allDay ? 'date' : 'datetime-local'))

// Offered categories: the known ones plus those the event carries that the list does not know.
const categoryOptions = computed(() => {
  const names = [...props.categoryNames]
  for (const name of form.value.categoryNames) if (!names.includes(name)) names.push(name)
  return names
})

// A monthly repeat on the 29th to the 31st skips the shorter months (RFC 5545).
const startDay = computed(() => {
  try {
    return Temporal.PlainDate.from(form.value.start.slice(0, 10)).day
  } catch {
    return 1
  }
})
const monthlyDayWarning = computed(() => form.value.repeat === 'monthly' && startDay.value > 28)

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value)
}

function toNames(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : []
}

// A model that the parent owns only shows a change after the parent has rendered again. Two
// edits in one tick (autofill, a fast paste) would both start from the old form and the second
// would undo the first, so every edit builds on the last one made here.
let latest = form.value
watch(form, (value) => (latest = value), { flush: 'sync' })

function update(next: EventForm) {
  latest = next
  form.value = next
}

function patch(change: Partial<EventForm>) {
  update({ ...latest, ...change })
}

function onAllDayChange(allDay: boolean) {
  update(setQuickAddAllDay(latest, allDay))
}

function onStartChange(start: string | number | null | undefined) {
  update(setQuickAddStart(latest, text(start)))
}

defineExpose({
  /** Opens the region that holds an error, so the invalid field can be seen and focused. */
  revealErrors(shown: EventFormErrors): void {
    if (shown.start || shown.end) whenOpen.value = true
    if (shown.organizer) detailsOpen.value = true
  },
  /** Puts the cursor into the title (where a dialog starts). */
  focusTitle(): boolean {
    const input = titleInput.value?.inputRef
    if (!input) return false
    input.focus()
    return true
  },
})
</script>

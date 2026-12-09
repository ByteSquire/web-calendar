<!--
  The resources of an event dialog (FR-17): the chosen ones with a button to remove each, and a
  select to add one. Choosing a resource books nothing by itself; the dialog books when the event
  is saved and "Book right away" is checked (BookRightAwayCheckbox beside the save button).
  `booked` lists resources the event already books, with their status as the server has it; one
  the viewer may cancel has a button for it (`cancel`), which cancels at once, as on the "Resource
  bookings" page.
  `warnings` says what already takes the time of a chosen resource (useSlotConflicts): text with an
  icon, announced politely, and never in the way of saving.
-->
<template>
  <fieldset
    v-if="offered.length > 0 || booked.length > 0 || modelValue.length > 0 || note"
    class="flex flex-col gap-2"
  >
    <legend class="text-sm font-medium">{{ t('Resources') }}</legend>

    <ul v-if="booked.length > 0" class="flex flex-col gap-1" data-booked-resources>
      <li
        v-for="item in booked"
        :key="item.name"
        class="flex min-h-11 items-center justify-between gap-2 text-sm"
      >
        <span class="flex items-center gap-2">
          <UIcon name="i-lucide-door-open" class="size-4 shrink-0" aria-hidden="true" />
          <span
            >{{ item.name
            }}<span v-if="item.status" class="text-toned" data-booking-status>
              ({{ statusWord(item.status) }})</span
            ></span
          >
        </span>
        <UButton
          v-if="item.cancellable"
          :label="t('Cancel booking')"
          icon="i-lucide-trash-2"
          color="neutral"
          variant="outline"
          class="min-h-11"
          :aria-label="t('Cancel booking of {name}', { name: item.name })"
          :disabled="disabled"
          @click="emit('cancel')"
        />
      </li>
    </ul>

    <ul v-if="chosen.length > 0" class="flex flex-col gap-1" data-chosen-resources>
      <li
        v-for="item in chosen"
        :key="item.id"
        class="flex min-h-11 items-center justify-between gap-2 rounded-lg border border-default ps-3"
      >
        <span class="flex items-center gap-2">
          <UIcon name="i-lucide-door-open" class="size-4 shrink-0" aria-hidden="true" />
          {{ item.name }}
        </span>
        <UButton
          icon="i-lucide-x"
          color="neutral"
          variant="ghost"
          class="size-11 justify-center"
          :aria-label="t('Remove {name}', { name: item.name })"
          :disabled="disabled"
          @click="remove(item.id)"
        />
      </li>
    </ul>

    <!-- Always in the page while resources are chosen, so a screen reader announces a change. -->
    <div v-if="chosen.length > 0" role="status" data-resource-conflicts>
      <div
        v-if="warnings.length > 0"
        class="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
      >
        <UIcon name="i-lucide-triangle-alert" class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <div class="flex flex-col gap-1">
          <p class="font-medium">{{ t('Already taken at this time') }}</p>
          <p v-for="line in warnings" :key="line">{{ line }}</p>
        </div>
      </div>
    </div>

    <USelect
      v-if="available.length > 0"
      v-model="picked"
      :items="available"
      :placeholder="t('Add a resource')"
      :aria-label="t('Add a resource')"
      class="w-full"
      :disabled="disabled"
      :ui="{ base: 'min-h-11', item: 'min-h-11 items-center' }"
      @update:model-value="pick"
    />

    <p v-if="note" data-resource-note class="text-sm text-toned">{{ note }}</p>
  </fieldset>
</template>

<script setup lang="ts">
import { N_, t, tv } from '~/utils/i18n'
import type { BookableResource } from '~/utils/resources/types'

const props = withDefaults(
  defineProps<{
    /** The resources the viewer may book. */
    offered: readonly BookableResource[]
    /** Ids of the resources chosen so far. */
    modelValue: readonly string[]
    /** Resources the event already books; `cancellable` adds a button that cancels the booking. */
    booked?: readonly { name: string; status?: string; cancellable?: boolean }[]
    /** Why booking works differently for this event (a series). */
    note?: string
    /** What already takes the time of a chosen resource, one sentence each. */
    warnings?: readonly string[]
    disabled?: boolean
  }>(),
  { booked: () => [], note: '', warnings: () => [], disabled: false },
)

// The status of the booking (the server's when known); shown in the person's language.
const STATUS_WORDS: Record<string, string> = {
  pending: N_('pending'),
  approved: N_('approved'),
  declined: N_('declined'),
  cancelled: N_('cancelled'),
}
const statusWord = (status: string) => tv(STATUS_WORDS[status] ?? status)

const emit = defineEmits<{ 'update:modelValue': [ids: string[]]; cancel: [] }>()

const chosen = computed(() =>
  props.modelValue.flatMap((id) => props.offered.find((item) => item.id === id) ?? []),
)
const available = computed(() =>
  props.offered
    .filter((item) => !props.modelValue.includes(item.id))
    .map((item) => ({ label: item.name, value: item.id })),
)

// The select only adds: once a resource is chosen it goes into the list above, and the select is
// back at its placeholder for the next one. A fixed `undefined` as its value would not do, as it
// never changes, so the select would keep showing the last choice.
const picked = ref<string | undefined>(undefined)

function pick(value: unknown) {
  if (value === undefined || value === null || value === '') return
  add(String(value))
  void nextTick(() => {
    picked.value = undefined
  })
}

function add(id: string) {
  if (!props.modelValue.includes(id)) emit('update:modelValue', [...props.modelValue, id])
}

function remove(id: string) {
  emit(
    'update:modelValue',
    props.modelValue.filter((item) => item !== id),
  )
}
</script>

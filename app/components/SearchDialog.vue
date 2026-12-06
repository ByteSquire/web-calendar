<!--
  Search for events (FR-34): opened by the magnifier in the top bar or Ctrl+K (⌘K on a Mac). A
  query finds the events whose title, place, description, categories or people hold every word of
  it (composables/useEventSearch.ts, utils/event-search.ts), in the calendars switched on and with
  the filters in use, in a range of dates around today. The range is a line under the field:
  one month back to one year ahead unless changed, a change is kept in this browser; "Default range"
  goes back. A repeating event is one result, at its next date (or its last, when all are past).
  Choosing a result shows its date in the view type that is shown and opens the event.

  The list is announced as a count (a polite status), not read out as it changes. The field takes
  the focus when the dialog opens (not on a touch screen, where it would bring up the keyboard
  over the results); the focus goes back to what opened it when it closes.
-->
<template>
  <UModal
    v-model:open="search.open.value"
    :title="t('Search events')"
    :description="t('In the calendars switched on, with the filters in use.')"
    :content="{ onOpenAutoFocus: focusField, onCloseAutoFocus: restoreFocus }"
    :ui="{ content: 'sm:max-w-xl' }"
  >
    <template #body>
      <div class="flex flex-col gap-3">
        <UInput
          ref="field"
          v-model="search.query.value"
          type="search"
          icon="i-lucide-search"
          :placeholder="t('Title, place, person…')"
          :aria-label="t('Search events')"
          autocomplete="off"
          :maxlength="SEARCH_QUERY_MAX"
          class="w-full"
          :ui="{ base: 'min-h-11' }"
          data-search-field
        />

        <fieldset class="flex flex-wrap items-end gap-x-3 gap-y-2 text-sm">
          <legend class="sr-only">{{ t('Dates searched') }}</legend>
          <UFormField :label="t('From')" name="search-from">
            <UInput
              type="date"
              :model-value="search.range.value.from.toString()"
              :ui="{ base: 'min-h-11' }"
              @update:model-value="setFrom"
            />
          </UFormField>
          <UFormField :label="t('To')" name="search-to">
            <UInput
              type="date"
              :model-value="search.range.value.to.toString()"
              :ui="{ base: 'min-h-11' }"
              @update:model-value="setTo"
            />
          </UFormField>
          <UButton
            v-if="!search.isDefaultRange.value"
            :label="t('Default range')"
            color="neutral"
            variant="ghost"
            class="min-h-11"
            @click="search.resetRange()"
          />
        </fieldset>
        <p v-if="rangeMessage" class="text-sm text-error" role="alert">{{ rangeMessage }}</p>

        <p class="text-sm text-toned" role="status" aria-live="polite">{{ statusText }}</p>
        <p
          v-for="problem in search.failed.value"
          :key="problem.name"
          class="text-sm text-warning"
          data-search-problem
        >
          {{
            t('{calendar} was not searched: {problem}', {
              calendar: problem.name,
              problem: problem.error,
            })
          }}
        </p>

        <ul v-if="search.results.value.length > 0" class="flex flex-col gap-1" data-search-results>
          <li v-for="result in search.results.value" :key="result.event.id">
            <button
              type="button"
              class="flex min-h-11 w-full items-start gap-3 rounded-md px-2 py-2 text-start hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary"
              @click="search.choose(result.event)"
            >
              <span
                class="mt-1.5 size-3 shrink-0 rounded-full"
                :style="{ backgroundColor: calendarOf(result.event)?.color }"
                aria-hidden="true"
              />
              <span class="flex min-w-0 flex-col">
                <span class="font-medium wrap-anywhere">{{
                  result.event.title || t('(No title)')
                }}</span>
                <span class="text-sm text-toned">{{ whenOf(result) }}</span>
                <span class="truncate text-sm text-muted">{{
                  calendarOf(result.event)?.name
                }}</span>
              </span>
            </button>
          </li>
        </ul>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { Temporal } from 'temporal-polyfill'
import type { CalendarEvent } from '../../shared/types/calendar'
import { describeEventWhen } from '~/utils/event-display'
import {
  SEARCH_QUERY_MAX,
  SEARCH_RANGE_MAX_DAYS,
  searchWords,
  type SearchResult,
} from '~/utils/event-search'
import { keepFocusOffControlsOnTouch } from '~/utils/focus'
import { t, tc } from '~/utils/i18n'

const search = useEventSearch()
const { calendarById } = useCalendarState()
useBackDismiss(search.open, () => {
  search.open.value = false
})

const field = useTemplateRef<{ inputRef?: HTMLInputElement }>('field')
let opener: HTMLElement | null = null
watch(search.open, (open) => {
  if (open) opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
})

function focusField(event: Event) {
  if (keepFocusOffControlsOnTouch(event)) return
  const input = field.value?.inputRef
  if (!input) return
  event.preventDefault()
  input.focus()
  input.select()
}

function restoreFocus(event: Event) {
  if (!opener?.isConnected) return
  event.preventDefault()
  opener.focus()
  opener = null
}

const calendarOf = (event: CalendarEvent) => calendarById.value.get(event.calendarId)

function whenOf(result: SearchResult): string {
  const when = describeEventWhen(result.event)
  const text = `${when.date}, ${when.time}`
  return result.repeats ? t('{when} · repeats', { when: text }) : text
}

/** A date field gives text; an empty or partial one leaves the range as it is. */
function parsed(value: unknown): Temporal.PlainDate | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  try {
    return Temporal.PlainDate.from(value)
  } catch {
    return null
  }
}

function setFrom(value: unknown) {
  const from = parsed(value)
  if (from) search.setRange({ ...search.range.value, from })
}

function setTo(value: unknown) {
  const to = parsed(value)
  if (to) search.setRange({ ...search.range.value, to })
}

const rangeMessage = computed(() => {
  if (search.rangeProblem.value === 'order') return t('The start must not be after the end.')
  if (search.rangeProblem.value === 'length') {
    return t('Search at most {days} days at a time.', { days: SEARCH_RANGE_MAX_DAYS })
  }
  return ''
})

const statusText = computed(() => {
  if (search.rangeProblem.value !== null) return ''
  if (search.loading.value) return t('Searching…')
  if (searchWords(search.query.value).length === 0) return ''
  const count = search.results.value.length
  return count === 0
    ? t('No events found.')
    : tc('{count} event found. | {count} events found.', count)
})
</script>

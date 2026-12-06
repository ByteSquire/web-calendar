<!--
  Adds a resource or changes one (name, type, place, capacity, description, and whether bookings
  need approval: the same switch managers have on "Resource bookings"), in the dialog of a new
  resource or on the "Resource" tab of a resource's dialog. The parent sends it and says whether it
  worked, with the server's messages per field in `errors`; only then is the form closed or
  cleared. Every field has a visible label; the heading names the form for assistive technology
  only, since the dialog's title already says what it is. `focusFirst` puts the focus in the name
  field.
-->
<template>
  <form
    class="flex flex-col gap-4"
    novalidate
    :aria-labelledby="headingId"
    :aria-busy="busy"
    @submit.prevent="submit"
  >
    <h2 :id="headingId" class="sr-only">{{ heading }}</h2>

    <UFormField :label="t('Name')" :error="problem ?? errors.name" required>
      <UInput ref="nameInput" v-model="draft.name" autocomplete="off" class="w-full max-w-md" />
    </UFormField>

    <URadioGroup
      v-model="draft.type"
      :legend="t('Type')"
      :items="typeItems"
      :ui="{ item: 'min-h-11 items-center' }"
      orientation="horizontal"
    />
    <p v-if="errors.type" class="text-sm text-error">
      {{ t('Type {problem}.', { problem: errors.type }) }}
    </p>

    <UFormField :label="t('Location')" :error="errors.location">
      <UInput v-model="draft.location" autocomplete="off" class="w-full max-w-md" />
    </UFormField>

    <UFormField
      :label="t('Capacity')"
      :help="t('Leave empty for no limit.')"
      :error="capacityProblem ?? errors.capacity"
    >
      <UInput v-model="draft.capacity" inputmode="numeric" autocomplete="off" class="w-40" />
    </UFormField>

    <UFormField :label="t('Description')" :error="errors.description">
      <UTextarea v-model="draft.description" :rows="3" class="w-full max-w-md" />
    </UFormField>

    <USwitch
      v-model="draft.requiresApproval"
      :label="t('Bookings need approval')"
      :description="
        t(
          'Off: a booking of a free time is approved at once; one of a time that is already requested waits for a manager.',
        )
      "
      class="min-h-11"
      :ui="{
        base: 'relative before:absolute before:-inset-x-2 before:-inset-y-3',
        label: 'flex min-h-11 cursor-pointer items-center',
      }"
    />

    <div class="flex flex-wrap gap-2">
      <UButton type="submit" :label="submitLabel" :icon="submitIcon" :loading="busy" />
      <UButton
        v-if="cancellable"
        type="button"
        :label="t('Cancel')"
        color="neutral"
        variant="outline"
        :disabled="busy"
        @click="emit('cancel')"
      />
    </div>
  </form>
</template>

<script setup lang="ts">
import { t, tv } from '~/utils/i18n'
import { RESOURCE_TYPES, emptyDraft, toBody, type ResourceDraft } from '~/utils/admin/resources'

const props = defineProps<{
  /** Fills the form (editing); without it the form is empty (adding). */
  initial?: ResourceDraft
  /** The server's messages by field name. */
  errors: Record<string, string>
  busy: boolean
  cancellable?: boolean
  /** Sends the body; true when it worked. */
  save: (body: NonNullable<ReturnType<typeof toBody>>) => Promise<boolean>
}>()
const emit = defineEmits<{ cancel: [] }>()

// Two of these forms can be on the page at once (a resource's dialog and the one that adds).
const headingId = useId()
const typeItems = computed(() =>
  RESOURCE_TYPES.map((type) => ({ value: type.value, label: tv(type.label) })),
)
const nameInput = useTemplateRef<{ inputRef: HTMLInputElement | null }>('nameInput')
const draft = reactive<ResourceDraft>({ ...(props.initial ?? emptyDraft()) })
const problem = ref<string | undefined>(undefined)
const capacityProblem = ref<string | undefined>(undefined)

const editing = computed(() => props.initial !== undefined)
const heading = computed(() => (editing.value ? t('Edit resource') : t('Add resource')))
const submitLabel = computed(() => (editing.value ? t('Save changes') : t('Add resource')))
const submitIcon = computed(() => (editing.value ? 'i-lucide-save' : 'i-lucide-plus'))

async function submit() {
  problem.value = undefined
  capacityProblem.value = undefined
  if (draft.name.trim() === '') {
    problem.value = t('Enter a name.')
    return
  }
  const body = toBody(draft)
  if (!body) {
    capacityProblem.value = t('Enter a whole number, or leave it empty.')
    return
  }
  if ((await props.save(body)) && !editing.value) Object.assign(draft, emptyDraft())
}

function focusFirst() {
  nameInput.value?.inputRef?.focus()
}

defineExpose({ focusFirst })
</script>

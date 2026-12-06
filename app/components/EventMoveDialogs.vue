<!--
  "Which events?" for a repeating event that was dragged (FR-36, composables/useEventMove.ts):
  the same question as Edit asks, before the move is saved. Cancel or Escape puts the event back.
  The layout mounts it once, for the standard views and the split view alike.
-->
<template>
  <RecurrenceScopeDialog
    :open="pending !== null"
    action="edit"
    :event-title="pending?.event.title ?? ''"
    :return-focus-to="null"
    @update:open="onOpen"
    @choose="decide"
  />
</template>

<script setup lang="ts">
const { pending, decide } = useEventMove()

function onOpen(open: boolean) {
  if (!open && pending.value) decide(null)
}
</script>

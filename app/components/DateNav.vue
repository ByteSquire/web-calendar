<!--
  Date navigation (FR-23): previous / today / next and the shown period, which opens a month
  calendar to jump to a date (PeriodPicker). The buttons are outlined, so they read as buttons. The
  period is announced politely after each step, so a screen reader hears where it went.
-->
<template>
  <div role="group" :aria-label="t('Date navigation')" class="flex items-center gap-1">
    <UButton
      icon="i-lucide-chevron-left"
      color="neutral"
      variant="outline"
      :aria-label="dateStepLabel('previous', rangeKind, customDays)"
      @click="prev"
    />
    <UButton :label="t('Today')" color="neutral" variant="outline" @click="today" />
    <UButton
      icon="i-lucide-chevron-right"
      color="neutral"
      variant="outline"
      :aria-label="dateStepLabel('next', rangeKind, customDays)"
      @click="next"
    />
    <!-- Below 1024 px the top bar shows the period in its first row instead. -->
    <PeriodPicker class="ms-2 hidden lg:block" />
  </div>
</template>

<script setup lang="ts">
import { dateStepLabel } from '~/utils/date-nav'
import { t } from '~/utils/i18n'

const { rangeKind, customDays, prev, next, today } = useCalendarState()
</script>

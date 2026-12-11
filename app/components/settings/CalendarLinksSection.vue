<!--
  Calendar links in Settings: the person's own links, to any calendar of the built-in service they
  see (their own, a shared one, a group's). A link shows what a share at its access level shows:
  "Busy times only" or "Can view", and no more than the person sees of the calendar. It reads the
  calendar as the person who made it, so it stops when they lose access, and while they have not
  signed in for the sign-in window. The heading with "Create link", the list and the dialogs for a
  new link and for the address and password of one are the component also used on the access page
  (LinksCalendarLinks); this section gives it its heading and the explanation. Design note: on this
  page, next to the app tokens, because it is the same kind of thing (a credential that outlives the
  session) and the sidebar has no room for a list with secrets. Admins also see the links of a
  calendar on the access page. Not in demo mode.
  A link can also show a view (a view link): the calendars of the view the person can read, as the
  view is at each visit. The dialog offers the views below the calendars; "Create link" in a view's
  menu in the sidebar comes here with `?linkView=<id>` and opens the dialog with that view chosen.
-->
<template>
  <section aria-labelledby="settings-links" class="flex flex-col gap-4">
    <LinksCalendarLinks
      :title="t('Calendar links')"
      title-tag="h2"
      heading-id="settings-links"
      :calendar-items="calendarItems"
      :view-items="viewItems"
      :initial-view="initialView"
    >
      <div class="flex flex-col gap-2">
        <p>
          {{
            t(
              'Give people without an account a view of one of your calendars, or of the calendars of one of your views, behind a password. A link shows what a share at its access level shows: the busy times only, or all events with their details.',
            )
          }}
        </p>
        <p class="text-sm text-toned">
          {{
            t(
              'It shows no more than you can see, and stops working when you lose access to the calendar or do not sign in to this app for {days}.',
              { days: tc('{count} day | {count} days', windowDays) },
            )
          }}
        </p>
      </div>
    </LinksCalendarLinks>
  </section>
</template>

<script setup lang="ts">
import { t, tc } from '~/utils/i18n'

const serverConfig = useServerConfigState()
const windowDays = computed(() => serverConfig.value?.signinWindowDays ?? 30)
const { calendars, views } = useCalendarState()
const route = useRoute()

// The calendars of the built-in service the person sees (their own, shared and group ones).
const calendarItems = computed(() =>
  calendars.value
    .filter(
      (calendar) => calendar.type === 'caldav' && calendar.id.startsWith('dav:') && calendar.href,
    )
    .map((calendar) => ({
      label: calendar.name,
      value: calendar.href!,
      ...(calendar.freeBusyOnly ? { freeBusyOnly: true } : {}),
    })),
)

// The views a link can show: the person's own, and the shared ones (which show the calendars of the
// person's own home they name, like the view does in the sidebar).
const viewItems = computed(() =>
  views.value
    .filter((view) => /^[1-9][0-9]*$/.test(view.id))
    .map((view) => ({ label: view.name, value: `view:${view.id}` })),
)

/** The view chosen by "Create link" in its menu in the sidebar, once the views are there. */
const initialView = computed(() => {
  const id = route.query.linkView
  return typeof id === 'string' && viewItems.value.some((item) => item.value === `view:${id}`)
    ? `view:${id}`
    : undefined
})
</script>

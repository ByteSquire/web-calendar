import { getRouterParam } from 'h3'
import { excludeCalendarFromLink, findCalendarLinkById } from '../../../../../../db/calendar-links'
import { defineAdminHandler } from '../../../../../../utils/api/admin-handler'
import { found, notFound } from '../../../../../../utils/api/errors'
import { parseId } from '../../../../../../utils/api/validation'
import { getCalendarRow } from '../../../../../../utils/access/service'
import { resolveViewLink } from '../../../../../../utils/links/view'

// Takes this calendar out of a view link, on the access page: the link keeps showing the other
// calendars of its view, never this one again (even while the view holds it), and its maker sees in
// Settings that an admin took it out. 404 unless the link is a view link that shows this calendar now.
export default defineAdminHandler((event, { db, audit, atomic }) => {
  const calendarId = parseId(getRouterParam(event, 'id'))
  const linkId = parseId(getRouterParam(event, 'linkId'))
  atomic(() => {
    found(getCalendarRow(db, calendarId))
    const link = findCalendarLinkById(db, linkId)
    const shows = link
      ? resolveViewLink(db, link)?.calendars.some((calendar) => calendar.calendarId === calendarId)
      : false
    if (!link || !shows) throw notFound()
    excludeCalendarFromLink(db, linkId, calendarId)
    audit('calendar_link.calendar_removed', `calendar_link:${linkId}`, {
      linkId,
      calendarId,
      viewId: link.view_id,
      label: link.label,
      byAdmin: true,
    })
  })
  return { removed: { id: linkId, calendarId } }
})

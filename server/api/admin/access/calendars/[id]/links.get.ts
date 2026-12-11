import { getRouterParam } from 'h3'
import { listCalendarLinksOfCalendar } from '../../../../../db/calendar-links'
import { defineAdminHandler } from '../../../../../utils/api/admin-handler'
import { apiConfig } from '../../../../../utils/api/config'
import { found } from '../../../../../utils/api/errors'
import { parseId } from '../../../../../utils/api/validation'
import { getCalendarRow } from '../../../../../utils/access/service'
import { linkView } from '../../../../../utils/links/service'
import { viewLinksOfCalendar } from '../../../../../utils/links/view'

// Every link to a calendar of the access page: the ones admins made here and the ones people made
// in Settings to it, with their addresses (the password is asked for one at a time), and the view
// links that show it now (removing one here takes only this calendar out of it).
export default defineAdminHandler((event, { db }) => {
  const id = parseId(getRouterParam(event, 'id'))
  found(getCalendarRow(db, id))
  const { tokenHashKey } = apiConfig()
  const links = [...listCalendarLinksOfCalendar(db, id), ...viewLinksOfCalendar(db, id)].sort(
    (a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : b.id - a.id),
  )
  return { links: links.map((link) => linkView(tokenHashKey, link)) }
})

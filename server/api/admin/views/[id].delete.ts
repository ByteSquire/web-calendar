import { getRouterParam, setResponseStatus } from 'h3'
import { deleteAdminView } from '../../../db/views'
import { defineAdminHandler } from '../../../utils/api/admin-handler'
import { found } from '../../../utils/api/errors'
import { parseId } from '../../../utils/api/validation'
import { deleteLinksOfView } from '../../../utils/links/view'

// Deletes a shared view, and the view links people made to it (each in the audit log); a user's
// view is 404 here.
export default defineAdminHandler((event, { db, audit, atomic }) => {
  const id = parseId(getRouterParam(event, 'id'))
  atomic(() => {
    const shared = db.prepare('SELECT 1 FROM views WHERE id = ? AND is_admin = 1').get(id)
    if (shared) deleteLinksOfView(db, id, audit)
    const view = found(deleteAdminView(db, id))
    audit('admin_view.deleted', String(view.id), { name: view.name })
  })
  setResponseStatus(event, 204)
  return null
})

import { getRouterParam, setResponseStatus } from 'h3'
import { recordAudit } from '../../db/audit-log'
import { deleteView } from '../../db/views'
import { requestIdOf } from '../../utils/api/admin-handler'
import { notFound } from '../../utils/api/errors'
import { defineApiHandler } from '../../utils/api/handler'
import { parseId } from '../../utils/api/validation'
import { deleteLinksOfView } from '../../utils/links/view'

// Deletes one of the caller's views, and the view links to it (each in the audit log): their
// addresses stop working at once.
export default defineApiHandler((event, { db, user, identity }) => {
  const id = parseId(getRouterParam(event, 'id'))
  const requestId = requestIdOf(event)
  const deleted = db.transaction(() => {
    const owned = db
      .prepare('SELECT 1 FROM views WHERE id = ? AND owner_id = ? AND is_admin = 0')
      .get(id, user.id)
    if (!owned) return false
    deleteLinksOfView(db, id, (action, target, details) =>
      recordAudit(db, { actorSub: identity.sub, action, target, details, requestId }),
    )
    return deleteView(db, user.id, id)
  })()
  if (!deleted) throw notFound()
  setResponseStatus(event, 204)
  return null
})

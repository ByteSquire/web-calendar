import { getRouterParam, readBody } from 'h3'
import { getResource, updateResource } from '../../../db/resources'
import { notifyAclChanged } from '../../../utils/access/ports'
import { defineAdminHandler } from '../../../utils/api/admin-handler'
import { found } from '../../../utils/api/errors'
import { expectValid, parseId } from '../../../utils/api/validation'
import { resourceDto } from '../../../utils/resources/dto'
import { depsOf } from '../../../utils/resources/http'
import { parseResourceUpdate } from '../../../utils/resources/input'
import { approveWaitingBookings, syncBlock } from '../../../utils/resources/service'

export default defineAdminHandler(async (event, { db, user, audit, atomic }) => {
  const id = parseId(getRouterParam(event, 'id'))
  const patch = expectValid(parseResourceUpdate(await readBody(event)))
  const deps = depsOf(event, db)
  const { saved, approved } = atomic(() => {
    const before = found(getResource(db, id))
    const resource = found(updateResource(db, id, patch))
    audit('resource.updated', `resource:${id}`, {
      resourceId: id,
      fields: Object.keys(patch).sort(),
    })
    // Approval switched off: the waiting bookings that are free are approved, as when a manager
    // switches it (setResourceApproval).
    const switchedOff = before.requires_approval === 1 && resource.requires_approval === 0
    return {
      saved: resourceDto(resource),
      approved: switchedOff ? approveWaitingBookings(deps, user, id) : [],
    }
  })
  for (const booking of approved) await syncBlock(deps, booking, { actorSub: user.sub })
  // Its calendar follows a new name, and a deactivated or reactivated resource loses or gets back
  // its shares (design §5).
  notifyAclChanged()
  return saved
})

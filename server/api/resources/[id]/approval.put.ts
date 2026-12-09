import { getRouterParam, readBody } from 'h3'
import { defineApiHandler } from '../../../utils/api/handler'
import { expectValid, parseId } from '../../../utils/api/validation'
import { actorOf } from '../../../utils/resources/caller'
import { bookingDto, resourceDto } from '../../../utils/resources/dto'
import { parseApprovalInput } from '../../../utils/resources/input'
import { depsOf, unwrap } from '../../../utils/resources/http'
import { setResourceApproval } from '../../../utils/resources/service'

// A manager of the resource switches whether its bookings wait for approval (FR-19). Switching it
// off approves the waiting bookings that overlap nothing; they come back in `approved`.
export default defineApiHandler(async (event, { db, user }) => {
  const id = parseId(getRouterParam(event, 'id'))
  const requiresApproval = expectValid(parseApprovalInput(await readBody(event)))
  const { resource, approved } = unwrap(
    await setResourceApproval(
      depsOf(event, db),
      await actorOf(event, db, user),
      id,
      requiresApproval,
    ),
  )
  return {
    resource: resourceDto(resource, 'manage'),
    approved: approved.map((booking) => bookingDto(db, booking, true)),
  }
})

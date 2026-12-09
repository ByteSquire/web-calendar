import { getRouterParam, readBody } from 'h3'
import { defineApiHandler } from '../../../../../utils/api/handler'
import { expectValid, parseId } from '../../../../../utils/api/validation'
import { actorOf } from '../../../../../utils/resources/caller'
import { bookingDto } from '../../../../../utils/resources/dto'
import { depsOf, requireBookingOf, unwrap } from '../../../../../utils/resources/http'
import { parseAcceptInput } from '../../../../../utils/resources/input'
import { acceptBooking } from '../../../../../utils/resources/service'

export default defineApiHandler(async (event, { db, user }) => {
  const resourceId = parseId(getRouterParam(event, 'id'))
  const bookingId = parseId(getRouterParam(event, 'bookingId'))
  requireBookingOf(db, resourceId, bookingId)
  const { replace } = expectValid(parseAcceptInput(await readBody(event)))
  const result = unwrap(
    await acceptBooking(depsOf(event, db), await actorOf(event, db, user), bookingId, { replace }),
  )
  const manager = result.booking.requester_id !== user.id
  return {
    booking: bookingDto(db, result.booking, manager),
    declined: result.declined.map((other) => bookingDto(db, other, true)),
    cancelled: result.cancelled.map((other) => bookingDto(db, other, true)),
  }
})

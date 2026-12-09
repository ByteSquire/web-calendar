import { getRouterParam, readBody } from 'h3'
import { defineApiHandler } from '../../../../../utils/api/handler'
import { expectValid, parseId } from '../../../../../utils/api/validation'
import { actorOf } from '../../../../../utils/resources/caller'
import { bookingDto } from '../../../../../utils/resources/dto'
import {
  depsOf,
  requireBookingOf,
  takeBookingToken,
  unwrap,
} from '../../../../../utils/resources/http'
import { parseBookingMove } from '../../../../../utils/resources/input'
import { moveBooking } from '../../../../../utils/resources/service'

// The booker moves their booking with its event: checked as a new booking is, and pending again
// unless the resource needs no approval and the new time is free (design §5).
export default defineApiHandler(async (event, { db, user }) => {
  const resourceId = parseId(getRouterParam(event, 'id'))
  const bookingId = parseId(getRouterParam(event, 'bookingId'))
  takeBookingToken(event, user.sub)
  const slot = expectValid(parseBookingMove(await readBody(event)))
  requireBookingOf(db, resourceId, bookingId)
  const { booking, moved } = unwrap(
    await moveBooking(depsOf(event, db), await actorOf(event, db, user), bookingId, slot),
  )
  return { booking: bookingDto(db, booking, false), moved }
})

import { readBody, setResponseStatus } from 'h3'
import { apiConfig } from '../../utils/api/config'
import { ApiError } from '../../utils/api/errors'
import { defineMemberHandler } from '../../utils/api/member-handler'
import { expectValid } from '../../utils/api/validation'
import { hashPassword, PasswordBusyError } from '../../utils/links/password'
import { getLinkReader } from '../../utils/links/ports'
import {
  createCalendarLink,
  createViewLink,
  linkView,
  parseLinkCreate,
} from '../../utils/links/service'

// Makes a password-protected link to one of the caller's calendars, at a level they have, or a view
// link to one of their views (or an admin view), which shows the calendars of the view they can read.
export default defineMemberHandler(async (event, ctx) => {
  const input = expectValid(parseLinkCreate(await readBody(event)))
  const { tokenHashKey } = apiConfig()
  try {
    const context = {
      db: ctx.db,
      reader: getLinkReader(),
      keyring: tokenHashKey,
      sub: ctx.identity.sub,
      userId: ctx.user.id,
      hashPassword,
      audit: ctx.audit,
      atomic: ctx.atomic,
    }
    const created =
      'viewId' in input
        ? await createViewLink(context, input)
        : await createCalendarLink(context, input)
    setResponseStatus(event, 201)
    return { link: linkView(tokenHashKey, created.link) }
  } catch (error) {
    if (error instanceof PasswordBusyError) {
      throw new ApiError(409, 'The server is busy; try again in a moment', { code: 'busy' })
    }
    throw error
  }
})

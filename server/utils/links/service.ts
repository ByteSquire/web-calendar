// Calendar links without HTTP: making one (in Settings as oneself, or on the access page as an
// admin), what its maker and admins see of it, and the two things the public page does with one
// (open it with the password, read its events). The routes in server/api/calendar-links,
// server/api/admin/access and server/api/link are thin frames around these.
//
// A link has the level of an access rule and works like a share at that level: `read` shows what a
// read share shows (the calendar data as Radicale returns it), `free_busy` shows what a free/busy
// share shows (Radicale's busy times, nothing of the events). It reads the calendar as its maker
// (made in Settings: never more than they see, and only while they sign in within the window) or as
// the collection's owner (made by an admin on the access page, like an access rule of the calendar).
import { createHash, randomBytes } from 'node:crypto'
import type { Database } from 'better-sqlite3'
import type { TokenHashKeys } from '../../db/app-tokens'
import {
  countCalendarLinks,
  countCalendarLinksOfCalendar,
  findCalendarLinkBySlugHash,
  insertCalendarLink,
  isSingleCalendarLink,
  touchCalendarLink,
  type CalendarLinkWithMaker,
  type LinkLevel,
} from '../../db/calendar-links'
import type { CalendarRow } from '../../db/types'
import { findViewVisibleTo } from '../../db/views'
import { ApiError, conflict, toBadRequest, upstreamFailed } from '../api/errors'
import { FieldErrors, finish, readObject, readText, type Parsed } from '../api/validation'
import { signinCutoff } from '../auth/window'
import { configuredLimit } from '../configured-limits'
import { calendarIdOfPath, ownCalendarPath, ownerOfPath } from './paths'
import { passwordProblem, verifyPassword } from './password'
import type { LinkReader } from './reader'
import { openLinkSecret, sealLinkSecret } from './secret'
import { createLinkSession, readLinkSession, type LinkSession } from './session'
import { readViewCalendars, viewCalendarsOf, ViewReadFailed, type ViewLinkRead } from './view'

export const MAX_LABEL_LENGTH = 100
const MAX_HREF_LENGTH = 600
/** The longest span one read may ask for: a year view with the days around it. */
export const MAX_RANGE_DAYS = 400
const DAY_MS = 24 * 60 * 60 * 1000

export interface LinkInput {
  label?: string
  level: LinkLevel
  password: string
}

function readLinkFields(object: Record<string, unknown>, errors: FieldErrors): Partial<LinkInput> {
  let label: string | undefined
  if (object.label !== undefined && object.label !== null && object.label !== '') {
    label = readText(object.label, 'label', MAX_LABEL_LENGTH, errors)
  }
  const level = object.level
  if (level !== 'read' && level !== 'free_busy') errors.add('level', 'must be read or free_busy')
  const problem = passwordProblem(object.password)
  if (problem) errors.add('password', problem)
  return {
    ...(label !== undefined ? { label } : {}),
    level: level as LinkLevel,
    password: object.password as string,
  }
}

/** What a link made in Settings shows: one calendar (its address in the app) or one view. */
export type LinkTarget = { calendarHref: string } | { viewId: number }

/**
 * `{ calendarHref | viewId, level, label?, password }`: a link made in Settings, to one calendar or
 * to one view (a view link), never both.
 */
export function parseLinkCreate(body: unknown): Parsed<LinkInput & LinkTarget> {
  const errors = new FieldErrors()
  const object = readObject(body, errors)
  let target: LinkTarget | undefined
  if (object.viewId !== undefined && object.viewId !== null) {
    if (object.calendarHref !== undefined && object.calendarHref !== null) {
      errors.add('viewId', 'give a calendar or a view, not both')
    } else if (
      typeof object.viewId !== 'number' ||
      !Number.isSafeInteger(object.viewId) ||
      object.viewId < 1
    ) {
      errors.add('viewId', 'must be the id of a view')
    } else {
      target = { viewId: object.viewId }
    }
  } else {
    const calendarHref = readText(object.calendarHref, 'calendarHref', MAX_HREF_LENGTH, errors)
    if (calendarHref !== undefined) target = { calendarHref }
  }
  const fields = readLinkFields(object, errors)
  return finish(errors, () => ({ ...(fields as LinkInput), ...target! }))
}

/** `{ level, label?, password }`: a link an admin makes on the access page. */
export function parseAdminLinkCreate(body: unknown): Parsed<LinkInput> {
  const errors = new FieldErrors()
  const fields = readLinkFields(readObject(body, errors), errors)
  return finish(errors, () => fields as LinkInput)
}

export const slugHashOf = (slug: string): string =>
  createHash('sha256').update(slug, 'utf8').digest('hex')

const SLUG = /^[A-Za-z0-9_-]{43}$/

export interface CreateContext {
  db: Database
  reader: LinkReader
  keyring: TokenHashKeys
  userId: number
  hashPassword(password: string): Promise<string>
  audit(action: string, target?: string, details?: Record<string, unknown>): void
  atomic<T>(work: () => T): T
  now?: Date
}

const fieldError = (field: string, message: string) => toBadRequest([{ field, message }])
const UPSTREAM = 'The calendar server did not answer. Try again.'

/**
 * Whether `principal` gets what the level shows of the calendar, asked of Radicale: a calendar
 * query for `read`, a free/busy query for `free_busy`. A free/busy share answers the second only.
 */
async function checkLevel(
  ctx: CreateContext,
  principal: string,
  path: string,
  level: LinkLevel,
): Promise<'ok' | 'denied'> {
  const now = ctx.now ?? new Date()
  const until = new Date(now.getTime() + DAY_MS)
  const answer =
    level === 'read'
      ? await ctx.reader.read(principal, path, now, until)
      : await ctx.reader.freeBusy(principal, path, now, until)
  if (answer.kind === 'error') throw upstreamFailed(UPSTREAM)
  return answer.kind === 'ok' ? 'ok' : 'denied'
}

type LinkFields =
  | {
      path: string
      calendarId: number | null
      readsAs: 'maker' | 'owner'
      name: string
      color: string | null
    }
  | { viewId: number; name: string }

async function insertLink(
  ctx: CreateContext,
  fields: LinkFields,
  input: LinkInput,
  /** Checked again in the transaction of the insert: a limit another request may have used up. */
  check?: () => void,
): Promise<{ link: CalendarLinkWithMaker; slug: string }> {
  const slug = randomBytes(32).toString('base64url')
  const slugHash = slugHashOf(slug)
  const passwordHash = await ctx.hashPassword(input.password)
  const name =
    'path' in fields
      ? (fields.name || fields.path.split('/')[2] || 'Calendar').slice(0, 200)
      : fields.name || 'View'
  const link = ctx.atomic(() => {
    check?.()
    const created = insertCalendarLink(ctx.db, {
      userId: ctx.userId,
      ...('path' in fields
        ? {
            collectionPath: fields.path,
            calendarName: name,
            calendarColor: fields.color,
            readsAs: fields.readsAs,
            calendarId: fields.calendarId,
            viewId: null,
          }
        : {
            collectionPath: null,
            calendarName: null,
            calendarColor: null,
            readsAs: 'maker' as const,
            calendarId: null,
            viewId: fields.viewId,
          }),
      label: input.label ?? name.slice(0, MAX_LABEL_LENGTH),
      slugHash,
      passwordHash,
      level: input.level,
      secretSealed: sealLinkSecret(ctx.keyring, slugHash, { slug, password: input.password }),
    })
    ctx.audit('calendar_link.created', `calendar_link:${created.id}`, {
      linkId: created.id,
      ...(created.view_id !== null
        ? { viewId: created.view_id }
        : { calendar: created.collection_path, calendarId: created.calendar_id }),
      level: created.level,
      readsAs: created.reads_as,
      label: created.label,
    })
    return created
  })
  return { link, slug }
}

/**
 * A link made in Settings, to a calendar the caller can view at the chosen level: Radicale must
 * answer the level's query as the caller. A person with a free/busy share can make a free/busy link
 * only, so a link never shows more than its maker sees.
 */
export async function createCalendarLink(
  ctx: CreateContext & { sub: string },
  input: LinkInput & { calendarHref: string },
): Promise<{ link: CalendarLinkWithMaker; slug: string }> {
  const path = ownCalendarPath(input.calendarHref, ctx.sub)
  if (!path) throw fieldError('calendarHref', 'must be one of your calendars')
  const max = configuredLimit('linksPerUser')
  if (countCalendarLinks(ctx.db, ctx.userId) >= max) {
    throw conflict('limit_reached', `You can have at most ${max} calendar links`, { max })
  }
  const probe = await ctx.reader.probe(ctx.sub, path)
  if (probe.kind === 'error') throw upstreamFailed(UPSTREAM)
  if (probe.kind !== 'ok' || !probe.isCalendar) {
    throw fieldError('calendarHref', 'must be one of your calendars')
  }
  if ((await checkLevel(ctx, ctx.sub, path, input.level)) === 'denied') {
    throw fieldError(
      'level',
      'is more than you can see of this calendar; you see its busy times only',
    )
  }
  // A calendar of the access page has at most so many links, whoever made them.
  const calendarId = calendarIdOfPath(ctx.db, path)
  if (calendarId !== null) checkCalendarLimit(ctx.db, calendarId)
  return insertLink(
    ctx,
    {
      path,
      calendarId,
      readsAs: 'maker',
      name: probe.name,
      color: probe.color,
    },
    input,
  )
}

/**
 * A view link made in Settings, to one of the caller's views or an admin view: it shows the
 * calendars of the view the caller can read (server/utils/links/view.ts). Refused while none of the
 * view's calendars is one it can show, or a "Can view" link while the caller sees every one of them
 * as busy times only.
 */
export async function createViewLink(
  ctx: CreateContext & { sub: string },
  input: LinkInput & { viewId: number },
): Promise<{ link: CalendarLinkWithMaker; slug: string }> {
  const view = findViewVisibleTo(ctx.db, ctx.userId, input.viewId)
  if (!view) throw fieldError('viewId', 'must be one of your views')
  const checkUserLimit = () => {
    const max = configuredLimit('linksPerUser')
    if (countCalendarLinks(ctx.db, ctx.userId) >= max) {
      throw conflict('limit_reached', `You can have at most ${max} calendar links`, { max })
    }
  }
  checkUserLimit()
  const calendars = viewCalendarsOf(ctx.db, view, ctx.sub)
  let shows = false
  for (const { path } of calendars) {
    if ((await checkLevel(ctx, ctx.sub, path, input.level)) === 'ok') {
      shows = true
      break
    }
  }
  if (!shows && input.level === 'read') {
    for (const { path } of calendars) {
      if ((await checkLevel(ctx, ctx.sub, path, 'free_busy')) === 'ok') {
        shows = true
        break
      }
    }
  }
  if (!shows) {
    throw fieldError(
      'viewId',
      'has no calendar a link can show: only calendars of this app in your own home count',
    )
  }
  return insertLink(ctx, { viewId: view.id, name: view.name }, input, checkUserLimit)
}

function checkCalendarLimit(db: Database, calendarId: number): void {
  const max = configuredLimit('linksPerCalendar')
  if (countCalendarLinksOfCalendar(db, calendarId) >= max) {
    throw conflict('calendar_limit_reached', `A calendar has at most ${max} links`, { max })
  }
}

/**
 * A link an admin makes on the access page: it belongs to the calendar, like an access rule, and
 * reads it as the principal that owns the collection, so it shows the calendar at its level
 * whoever made it, until it is removed or the calendar is deleted.
 */
export async function createAdminCalendarLink(
  ctx: CreateContext,
  calendar: Pick<CalendarRow, 'id' | 'name' | 'color' | 'collection_path'>,
  input: LinkInput,
): Promise<{ link: CalendarLinkWithMaker; slug: string }> {
  checkCalendarLimit(ctx.db, calendar.id)
  const path = calendar.collection_path
  if ((await checkLevel(ctx, ownerOfPath(path), path, input.level)) === 'denied') {
    throw new ApiError(409, 'The calendar server does not have this calendar any more', {
      code: 'no_collection',
    })
  }
  return insertLink(
    ctx,
    { path, calendarId: calendar.id, readsAs: 'owner', name: calendar.name, color: calendar.color },
    input,
  )
}

/** A link as its maker and admins see it in a list: the address when it can be shown, no password. */
export function linkView(
  keyring: TokenHashKeys,
  link: CalendarLinkWithMaker,
  /** For a view link in its maker's list: the calendars admins took out of it. */
  extra: { excluded?: string[] } = {},
) {
  const secret = openLinkSecret(keyring, link.slug_hash, link.secret_sealed)
  return {
    id: link.id,
    label: link.label,
    /** The calendar's name, or the view's (as it is now) for a view link. */
    calendarName: link.calendar_name ?? link.view_name ?? '',
    /** The view of a view link; null for a link to one calendar. */
    viewId: link.view_id,
    ...(extra.excluded ? { excluded: extra.excluded } : {}),
    calendarColor: link.calendar_color,
    calendarId: link.calendar_id,
    level: link.level,
    readsAs: link.reads_as,
    maker: link.maker_name || link.maker_username || 'Unknown person',
    createdAt: link.created_at,
    lastUsedAt: link.last_used_at,
    /** The random part of the address; null when it cannot be shown (an old link, a dropped key). */
    slug: secret?.slug ?? null,
  }
}

/** The password of a link for showing it; null when it cannot be shown. The caller audits. */
export function linkPassword(keyring: TokenHashKeys, link: CalendarLinkWithMaker): string | null {
  return openLinkSecret(keyring, link.slug_hash, link.secret_sealed)?.password ?? null
}

// ---- The public side ----------------------------------------------------------------------------

/** What a visitor is told: the link does not exist, was removed or does not work at the moment. */
export class LinkUnavailableError extends Error {
  constructor() {
    super('This link does not exist, was removed or does not work at the moment')
    this.name = 'LinkUnavailableError'
  }
}

export class WrongPasswordError extends Error {
  constructor() {
    super('The password is not right')
    this.name = 'WrongPasswordError'
  }
}

export class SessionError extends Error {
  constructor() {
    super('Enter the password again')
    this.name = 'SessionError'
  }
}

export interface PublicContext {
  db: Database
  keyring: TokenHashKeys
  /** NUXT_SIGNIN_WINDOW_DAYS in ms: a link made in Settings works while its maker signs in. */
  windowMs: number
  now?: Date
}

/** The principal a link reads as. */
const readerOf = (link: CalendarLinkWithMaker): string =>
  link.reads_as === 'owner' && link.collection_path !== null
    ? ownerOfPath(link.collection_path)
    : link.maker_sub

/**
 * The link of a slug, if it may be used now. A link made in Settings acts as its maker, so it
 * follows the rule of app tokens: it works while the maker has signed in within the window (the
 * identity provider never tells Radicale that a person left). A link of the access page belongs to
 * the calendar and has no such limit.
 */
function usableLink(ctx: PublicContext, slug: string): CalendarLinkWithMaker {
  if (!SLUG.test(slug)) throw new LinkUnavailableError()
  const link = findCalendarLinkBySlugHash(ctx.db, slugHashOf(slug))
  if (!link) throw new LinkUnavailableError()
  if (link.reads_as === 'maker') {
    const cutoff = signinCutoff(ctx.windowMs, ctx.now ?? new Date())
    if (!link.maker_last_seen_at || link.maker_last_seen_at < cutoff) {
      throw new LinkUnavailableError()
    }
  }
  return link
}

export interface OpenedLink extends LinkSession {
  /** The calendar, or for a view link the view (by its name now; it has no colour). */
  calendar: { name: string; color: string | null }
  level: LinkLevel
  /** `view`: a view link, whose reads bring several calendars. */
  kind: 'calendar' | 'view'
}

/** The password of the link was right: a session for its page. The caller throttles first. */
export async function openCalendarLink(
  ctx: PublicContext,
  slug: string,
  password: string,
): Promise<{ linkId: number; opened: OpenedLink }> {
  const link = usableLink(ctx, slug)
  if (!(await verifyPassword(password, link.password_hash))) throw new WrongPasswordError()
  const now = ctx.now ?? new Date()
  touchCalendarLink(ctx.db, link, now)
  return {
    linkId: link.id,
    opened: {
      ...createLinkSession(ctx.keyring, link.id, now),
      calendar:
        link.view_id !== null
          ? { name: link.view_name ?? link.label, color: null }
          : { name: link.calendar_name ?? link.label, color: link.calendar_color },
      level: link.level,
      kind: link.view_id !== null ? 'view' : 'calendar',
    },
  }
}

/** `from` and `to` of a read: ISO date-times, `to` after `from`, at most MAX_RANGE_DAYS apart. */
export function parseRange(
  from: unknown,
  to: unknown,
): { ok: true; start: Date; end: Date } | { ok: false } {
  if (typeof from !== 'string' || typeof to !== 'string') return { ok: false }
  if (from.length > 40 || to.length > 40) return { ok: false }
  const start = new Date(from)
  const end = new Date(to)
  const startMs = start.getTime()
  const endMs = end.getTime()
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return { ok: false }
  if (endMs - startMs > MAX_RANGE_DAYS * DAY_MS) return { ok: false }
  if (start.getUTCFullYear() < 1900 || end.getUTCFullYear() > 9999) return { ok: false }
  return { ok: true, start, end }
}

const readsRunning = new Map<string, number>()

export class ReadsBusyError extends Error {
  constructor() {
    super('This calendar is being read already; try again in a moment')
    this.name = 'ReadsBusyError'
  }
}

export type LinkRead =
  { level: 'read'; objects: string[] } | { level: 'free_busy'; freeBusy: string } | ViewLinkRead

/**
 * What the link shows in the range, read as its principal. `read`: the calendar objects as Radicale
 * returns them, as a read share gets them. `free_busy`: Radicale's busy times, and no other request
 * is made, so not even a principal that could read more gets the events. A session of another
 * link, an expired one or one of a removed link is refused; at most NUXT_LIMITS_LINK_READS_PER_MAKER
 * (2) reads of one principal's links run at once: they bypass the gateway's own cap.
 */
export async function readCalendarLink(
  ctx: PublicContext & { reader: LinkReader },
  slug: string,
  token: string | null | undefined,
  range: { start: Date; end: Date },
): Promise<LinkRead> {
  const link = usableLink(ctx, slug)
  const linkId = readLinkSession(ctx.keyring, token, ctx.now ?? new Date())
  if (linkId === null || linkId !== link.id) throw new SessionError()
  const principal = readerOf(link)
  const running = readsRunning.get(principal) ?? 0
  if (running >= configuredLimit('linkReadsPerMaker')) throw new ReadsBusyError()
  readsRunning.set(principal, running + 1)
  try {
    if (link.view_id !== null) {
      let read: ViewLinkRead | null
      try {
        read = await readViewCalendars(ctx, link, principal, range)
      } catch (error) {
        if (error instanceof ViewReadFailed) throw upstreamFailed(UPSTREAM)
        throw error
      }
      if (!read) throw new LinkUnavailableError()
      return read
    }
    if (!isSingleCalendarLink(link)) throw new LinkUnavailableError()
    if (link.level === 'free_busy') {
      const busy = await ctx.reader.freeBusy(
        principal,
        link.collection_path,
        range.start,
        range.end,
      )
      if (busy.kind === 'error') throw upstreamFailed(UPSTREAM)
      if (busy.kind !== 'ok') throw new LinkUnavailableError()
      return { level: 'free_busy', freeBusy: busy.text }
    }
    const read = await ctx.reader.read(principal, link.collection_path, range.start, range.end)
    if (read.kind === 'error') throw upstreamFailed(UPSTREAM)
    // The principal cannot read the calendar any more (the share ended, the calendar is gone).
    if (read.kind !== 'ok') throw new LinkUnavailableError()
    return { level: 'read', objects: read.objects }
  } finally {
    const left = (readsRunning.get(principal) ?? 1) - 1
    if (left > 0) readsRunning.set(principal, left)
    else readsRunning.delete(principal)
  }
}

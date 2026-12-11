// View links (design §8, "View links"): a calendar link to a view of its maker, which shows every
// calendar of the view the maker can read, as the view is at each visit. It always reads as its
// maker, so it never shows more than they see:
//
// - Of the view, only the calendars of the built-in service in the maker's own home count (what the
//   app lists for them), no resource's calendar, and at most NUXT_LIMITS_CALENDARS_PER_LINK of them.
//   A calendar of another person's home (an admin view names the paths of the admin who made it) is
//   left out, as the app leaves it out of the view for them.
// - A calendar an admin took out of the link on the access page stays out (calendar_link_exclusions).
// - Each visit asks Radicale as the maker: a calendar they cannot read any more is left out, one they
//   see as busy times only shows busy times on a "Can view" link. A calendar server that does not
//   answer fails the whole read, so a calendar never shows as free because it could not be read.
// - The visitor gets an opaque key per calendar, its name and colour, and its events or busy times:
//   no store path, no calendar id, nothing about the calendars that were left out.
import { createHmac } from 'node:crypto'
import type { Database } from 'better-sqlite3'
import { isResourceCollectionName } from '../../../shared/utils/resource-calendar-name'
import { toKeyring, type TokenHashKeys } from '../../db/app-tokens'
import {
  deleteCalendarLink,
  excludedCalendarIds,
  listLinksOfView,
  listViewLinks,
  type CalendarLinkWithMaker,
  type LinkLevel,
} from '../../db/calendar-links'
import { findViewVisibleTo, type ViewEntry } from '../../db/views'
import { configuredLimit } from '../configured-limits'
import { calendarIdOfPath, ownCalendarPath } from './paths'
import type { LinkReader } from './reader'

/** A calendar a view link shows: its store path in the maker's home and its calendar of the access page. */
export interface ViewLinkCalendar {
  path: string
  calendarId: number | null
}

/** The most a view link reads for one visitor read, all calendars together. */
export const VIEW_READ_MAX_BYTES = 16 * 1024 * 1024

/**
 * The calendars of the view a view link shows now, before Radicale is asked: in view order, without
 * duplicates. Null when the link is no view link or its view is gone or not the maker's to see.
 */
export function resolveViewLink(
  db: Database,
  link: Pick<CalendarLinkWithMaker, 'id' | 'user_id' | 'view_id' | 'maker_sub'>,
): { view: ViewEntry; calendars: ViewLinkCalendar[] } | null {
  if (link.view_id === null) return null
  const view = findViewVisibleTo(db, link.user_id, link.view_id)
  if (!view) return null
  return {
    view,
    calendars: viewCalendarsOf(db, view, link.maker_sub, excludedCalendarIds(db, link.id)),
  }
}

/** The calendars of `view` a view link of `sub` would show, without the excluded ones. */
export function viewCalendarsOf(
  db: Database,
  view: ViewEntry,
  sub: string,
  excluded: ReadonlySet<number> = new Set(),
): ViewLinkCalendar[] {
  const max = configuredLimit('calendarsPerLink')
  const seen = new Set<string>()
  const calendars: ViewLinkCalendar[] = []
  for (const { ref } of view.calendars) {
    if (calendars.length >= max) break
    if (!ref.startsWith('dav:')) continue
    const path = ownCalendarPath(ref.slice('dav:'.length), sub)
    if (!path || seen.has(path)) continue
    seen.add(path)
    if (isResourceCollectionName(path.split('/')[2] ?? '')) continue
    const calendarId = calendarIdOfPath(db, path)
    if (calendarId !== null && excluded.has(calendarId)) continue
    calendars.push({ path, calendarId })
  }
  return calendars
}

/** The view links that show a calendar of the access page now (the database alone decides). */
export function viewLinksOfCalendar(db: Database, calendarId: number): CalendarLinkWithMaker[] {
  return listViewLinks(db).filter((link) =>
    resolveViewLink(db, link)?.calendars.some((calendar) => calendar.calendarId === calendarId),
  )
}

/** The key the visitor's page knows a calendar of the link by: stable, and says nothing of it. */
export function viewCalendarKey(keyring: TokenHashKeys, linkId: number, path: string): string {
  return createHmac('sha256', toKeyring(keyring).current.key)
    .update(`web-calendar view-link calendar v1|${linkId}|${path}`)
    .digest('base64url')
    .slice(0, 16)
}

export type ViewCalendarRead = { key: string; name: string; color: string | null } & (
  { level: 'read'; objects: string[] } | { level: 'free_busy'; freeBusy: string }
)

export interface ViewLinkRead {
  kind: 'view'
  level: LinkLevel
  calendars: ViewCalendarRead[]
}

/** The calendar server did not answer, or the answers were too big together. */
export class ViewReadFailed extends Error {
  constructor() {
    super('The calendar server did not answer')
    this.name = 'ViewReadFailed'
  }
}

/**
 * Reads the calendars of a view link in the range, as `principal` (its maker), one after the other
 * so that NUXT_LIMITS_LINK_READS_PER_MAKER still counts the requests that run at once. Null when the
 * view is gone. Throws ViewReadFailed when the calendar server fails.
 */
export async function readViewCalendars(
  ctx: { db: Database; keyring: TokenHashKeys; reader: LinkReader },
  link: CalendarLinkWithMaker,
  principal: string,
  range: { start: Date; end: Date },
): Promise<ViewLinkRead | null> {
  const resolved = resolveViewLink(ctx.db, link)
  if (!resolved) return null
  const result: ViewLinkRead = { kind: 'view', level: link.level, calendars: [] }
  if (resolved.calendars.length === 0) return result
  const home = await ctx.reader.home(principal)
  if (home.kind !== 'ok') throw new ViewReadFailed()
  let bytes = 0
  const spend = (size: number) => {
    bytes += size
    if (bytes > VIEW_READ_MAX_BYTES) throw new ViewReadFailed()
  }
  for (const { path } of resolved.calendars) {
    // Not in the maker's home (any more): gone, or no longer shared with them.
    const listed = home.calendars.get(path)
    if (!listed) continue
    const shown = {
      key: viewCalendarKey(ctx.keyring, link.id, path),
      name: (listed.name || path.split('/')[2] || '').slice(0, 200),
      color: listed.color,
    }
    if (link.level === 'read') {
      const read = await ctx.reader.read(principal, path, range.start, range.end)
      if (read.kind === 'error') throw new ViewReadFailed()
      if (read.kind === 'ok') {
        spend(read.objects.reduce((sum, object) => sum + object.length, 0))
        result.calendars.push({ ...shown, level: 'read', objects: read.objects })
        continue
      }
      if (read.kind === 'no_collection') continue
      // 403: the maker sees this calendar as busy times only, so the link shows no more.
    }
    const busy = await ctx.reader.freeBusy(principal, path, range.start, range.end)
    if (busy.kind === 'error') throw new ViewReadFailed()
    if (busy.kind !== 'ok') continue
    spend(busy.text.length)
    result.calendars.push({ ...shown, level: 'free_busy', freeBusy: busy.text })
  }
  return result
}

/**
 * Deletes the links of a view that is being deleted, each with its audit entry (the cascade of the
 * table would delete them unseen). Call it in the transaction that deletes the view.
 */
export function deleteLinksOfView(
  db: Database,
  viewId: number,
  audit: (action: string, target?: string, details?: Record<string, unknown>) => void,
): number {
  const links = listLinksOfView(db, viewId)
  for (const link of links) {
    deleteCalendarLink(db, link.id)
    audit('calendar_link.deleted', `calendar_link:${link.id}`, {
      linkId: link.id,
      viewId,
      level: link.level,
      label: link.label,
      withView: true,
    })
  }
  return links.length
}

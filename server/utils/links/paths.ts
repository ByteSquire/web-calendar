// Where the calendar of a link is: the store path of a calendar in a person's own home, the calendar
// of the access page a path is, and the principal that owns a collection. Shared by the links to one
// calendar and the view links (server/utils/links/service.ts, view.ts).
import type { Database } from 'better-sqlite3'
import { sharedCalendarId } from '../../../shared/utils/shared-calendar-name'
import { PathRejection, resolvePublicPath } from '../gateway/paths'

/**
 * The store path of a calendar in the caller's own home, from the address the app uses for it
 * (`/caldav/<sub>/<calendar>/`), decoded. Null for anything else: another person's home, a path that
 * is not one calendar, or one the gateway would refuse. Shared and group calendars are in the
 * member's own home too (Radicale maps them there).
 */
export function ownCalendarPath(href: string, sub: string): string | null {
  let upstream: string
  try {
    upstream = resolvePublicPath(href, { allowQuery: false }).upstreamPath
  } catch (error) {
    if (error instanceof PathRejection) return null
    throw error
  }
  const segments = upstream.split('/').slice(1)
  if (segments.length !== 3 || segments[2] !== '') return null
  const [home, calendar] = segments.map((segment) => decodeURIComponent(segment))
  if (home !== sub || !calendar) return null
  return `/${home}/${calendar}/`
}

/**
 * The calendar of the access page a path in a person's home is: a share is named after the
 * calendar's id (`shared-<id>[-group]`), an own calendar is found by its collection path.
 */
export function calendarIdOfPath(db: Database, path: string): number | null {
  const name = path.split('/')[2] ?? ''
  const shared = sharedCalendarId(name)
  const id =
    shared ??
    (
      db
        .prepare<[string], { id: number }>('SELECT id FROM calendars WHERE collection_path = ?')
        .get(path) ?? null
    )?.id ??
    null
  if (id === null) return null
  return db.prepare('SELECT 1 FROM calendars WHERE id = ?').get(id) ? id : null
}

/** The principal that owns a collection: the first segment of its path. */
export const ownerOfPath = (path: string): string => path.split('/')[1] ?? ''

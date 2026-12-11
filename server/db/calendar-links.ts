import type { Database } from 'better-sqlite3'

// Rows of `calendar_links` (migrations 011, 012 and 018) and `calendar_link_exclusions` (018). The rules (who may make a link, what is
// checked) live in server/utils/links; this file reads and writes rows. A list never carries a hash
// or the sealed secret out of the server: the routes open the secret for the ones who may see it.

export type LinkLevel = 'read' | 'free_busy'
export type LinkReadsAs = 'maker' | 'owner'

export interface CalendarLinkRow {
  id: number
  user_id: number
  /** The calendar of a link to one calendar; null for a view link. */
  collection_path: string | null
  calendar_name: string | null
  calendar_color: string | null
  label: string
  slug_hash: string
  password_hash: string
  last_used_at: string | null
  created_at: string
  updated_at: string
  level: LinkLevel
  reads_as: LinkReadsAs
  calendar_id: number | null
  secret_sealed: string | null
  /** The view of a view link (migration 018); null for a link to one calendar. */
  view_id: number | null
}

/** A link to one calendar: what the code of those links may rely on. */
export type SingleCalendarLink<T extends CalendarLinkRow = CalendarLinkRow> = T & {
  collection_path: string
  calendar_name: string
  view_id: null
}

export function isSingleCalendarLink<T extends CalendarLinkRow>(
  link: T,
): link is SingleCalendarLink<T> {
  return link.view_id === null && link.collection_path !== null && link.calendar_name !== null
}

/** A link with its maker, as the lists and the public routes need it. */
export interface CalendarLinkWithMaker extends CalendarLinkRow {
  maker_sub: string
  maker_name: string | null
  maker_username: string | null
  maker_last_seen_at: string | null
  /** The name of the view of a view link, as it is now. */
  view_name: string | null
}

/** `last_used_at` is written at most this often, so a busy page does not write on every read. */
const LAST_USED_INTERVAL_MS = 60 * 60 * 1000

const WITH_MAKER = `SELECT l.*, u.oidc_sub AS maker_sub, u.name AS maker_name,
    u.username AS maker_username, u.last_seen_at AS maker_last_seen_at, v.name AS view_name
  FROM calendar_links l JOIN users u ON u.id = l.user_id LEFT JOIN views v ON v.id = l.view_id`

export interface NewCalendarLink {
  userId: number
  collectionPath: string | null
  calendarName: string | null
  calendarColor: string | null
  label: string
  slugHash: string
  passwordHash: string
  level: LinkLevel
  readsAs: LinkReadsAs
  calendarId: number | null
  secretSealed: string
  viewId: number | null
}

export function insertCalendarLink(db: Database, link: NewCalendarLink): CalendarLinkWithMaker {
  const id = Number(
    db
      .prepare<NewCalendarLink>(
        `INSERT INTO calendar_links
           (user_id, collection_path, calendar_name, calendar_color, label, slug_hash, password_hash,
            level, reads_as, calendar_id, secret_sealed, view_id)
         VALUES (@userId, @collectionPath, @calendarName, @calendarColor, @label, @slugHash,
            @passwordHash, @level, @readsAs, @calendarId, @secretSealed, @viewId)`,
      )
      .run(link).lastInsertRowid,
  )
  return findCalendarLinkById(db, id)!
}

export function findCalendarLinkById(db: Database, id: number): CalendarLinkWithMaker | null {
  return db.prepare<[number], CalendarLinkWithMaker>(`${WITH_MAKER} WHERE l.id = ?`).get(id) ?? null
}

/** The links a person made, newest first. */
export function listCalendarLinksOfUser(db: Database, userId: number): CalendarLinkWithMaker[] {
  return db
    .prepare<[number], CalendarLinkWithMaker>(
      `${WITH_MAKER} WHERE l.user_id = ? ORDER BY l.created_at DESC, l.id DESC`,
    )
    .all(userId)
}

/** Every link to a calendar of the access page, whoever made it, newest first. */
export function listCalendarLinksOfCalendar(
  db: Database,
  calendarId: number,
): CalendarLinkWithMaker[] {
  return db
    .prepare<[number], CalendarLinkWithMaker>(
      `${WITH_MAKER} WHERE l.calendar_id = ? ORDER BY l.created_at DESC, l.id DESC`,
    )
    .all(calendarId)
}

export function countCalendarLinks(db: Database, userId: number): number {
  return db
    .prepare<[number], { n: number }>('SELECT COUNT(*) AS n FROM calendar_links WHERE user_id = ?')
    .get(userId)!.n
}

export function countCalendarLinksOfCalendar(db: Database, calendarId: number): number {
  return db
    .prepare<[number], { n: number }>(
      'SELECT COUNT(*) AS n FROM calendar_links WHERE calendar_id = ?',
    )
    .get(calendarId)!.n
}

/** Deletes a link; false when there is none of that id. */
export function deleteCalendarLink(db: Database, id: number): boolean {
  return db.prepare('DELETE FROM calendar_links WHERE id = ?').run(id).changes > 0
}

/** The link with this slug hash, with its maker; null when there is none (or it was removed). */
export function findCalendarLinkBySlugHash(
  db: Database,
  slugHash: string,
): CalendarLinkWithMaker | null {
  return (
    db
      .prepare<[string], CalendarLinkWithMaker>(`${WITH_MAKER} WHERE l.slug_hash = ?`)
      .get(slugHash) ?? null
  )
}

/** Notes a use of the link, at most once an hour. */
export function touchCalendarLink(db: Database, link: CalendarLinkRow, now = new Date()): void {
  const last = link.last_used_at ? Date.parse(link.last_used_at) : Number.NaN
  if (Number.isFinite(last) && now.getTime() - last < LAST_USED_INTERVAL_MS) return
  db.prepare('UPDATE calendar_links SET last_used_at = ? WHERE id = ?').run(
    now.toISOString(),
    link.id,
  )
}

/** Every view link, with its maker: the access page picks those that show one of its calendars. */
export function listViewLinks(db: Database): CalendarLinkWithMaker[] {
  return db
    .prepare<[], CalendarLinkWithMaker>(
      `${WITH_MAKER} WHERE l.view_id IS NOT NULL ORDER BY l.created_at DESC, l.id DESC`,
    )
    .all()
}

/** The links of a view, for deleting them with the view. */
export function listLinksOfView(db: Database, viewId: number): CalendarLinkWithMaker[] {
  return db
    .prepare<[number], CalendarLinkWithMaker>(`${WITH_MAKER} WHERE l.view_id = ? ORDER BY l.id`)
    .all(viewId)
}

/** The calendars of the access page an admin took out of a view link. */
export function excludedCalendarIds(db: Database, linkId: number): Set<number> {
  return new Set(
    db
      .prepare<[number], number>(
        'SELECT calendar_id FROM calendar_link_exclusions WHERE link_id = ?',
      )
      .pluck()
      .all(linkId),
  )
}

/** The names of the calendars taken out of a view link, for its maker; oldest first. */
export function excludedCalendars(
  db: Database,
  linkId: number,
): { calendarId: number; name: string }[] {
  return db
    .prepare<[number], { calendarId: number; name: string }>(
      `SELECT c.id AS calendarId, c.name AS name FROM calendar_link_exclusions e
       JOIN calendars c ON c.id = e.calendar_id WHERE e.link_id = ?
       ORDER BY e.created_at, c.id`,
    )
    .all(linkId)
}

/** Takes a calendar out of a view link; false when it was out already. */
export function excludeCalendarFromLink(db: Database, linkId: number, calendarId: number): boolean {
  return (
    db
      .prepare(
        'INSERT OR IGNORE INTO calendar_link_exclusions (link_id, calendar_id) VALUES (?, ?)',
      )
      .run(linkId, calendarId).changes > 0
  )
}

// Saved filters (FR-5): a named text, category, status, person or repeating-events filter that
// belongs to one user.
// `mode` says whether it shows only the events it matches or hides them.
import type { Database } from 'better-sqlite3'
import { conflict } from '../utils/api/errors'
import type { FilterKind, FilterMode, FilterRow } from './types'
import { configuredLimit } from '../utils/configured-limits'

export const FILTER_KINDS: readonly FilterKind[] = [
  'text',
  'category',
  'status',
  'person',
  'recurring',
]
export const FILTER_MODES: readonly FilterMode[] = ['only', 'hide']
export const FILTER_STATUSES = ['confirmed', 'tentative', 'cancelled'] as const
/** The one value of a `recurring` filter: it looks for nothing but that the event repeats. */
export const RECURRING_FILTER_VALUE = 'recurring'

export interface FilterEntry {
  id: number
  name: string
  kind: FilterKind
  value: string
  mode: FilterMode
}

/** A validated create or update body. */
export type FilterInput = Omit<FilterEntry, 'id'>

function toFilter(row: FilterRow): FilterEntry {
  return { id: row.id, name: row.name, kind: row.kind, value: row.value, mode: row.mode }
}

/** The user's own filters, oldest first. */
export function listFilters(db: Database, userId: number): FilterEntry[] {
  return db
    .prepare<[number], FilterRow>('SELECT * FROM filters WHERE owner_id = ? ORDER BY id')
    .all(userId)
    .map(toFilter)
}

/** Throws a 409 `limit_reached` when the user has as many filters as NUXT_LIMITS_FILTERS_PER_USER allows already. */
export function createFilter(db: Database, userId: number, input: FilterInput): FilterEntry {
  const create = db.transaction(() => {
    const { count } = db
      .prepare<[number], { count: number }>(
        'SELECT COUNT(*) AS count FROM filters WHERE owner_id = ?',
      )
      .get(userId)!
    if (count >= configuredLimit('filtersPerUser')) {
      throw conflict(
        'limit_reached',
        `At most ${configuredLimit('filtersPerUser')} filters are allowed per user`,
      )
    }
    return db
      .prepare<[number, string, string, string, string], FilterRow>(
        'INSERT INTO filters (owner_id, name, kind, value, mode) VALUES (?, ?, ?, ?, ?) RETURNING *',
      )
      .get(userId, input.name, input.kind, input.value, input.mode)!
  })
  return toFilter(create.immediate())
}

/** Replaces name, kind, value and mode. Null when the user has no such filter. */
export function updateFilter(
  db: Database,
  userId: number,
  id: number,
  input: FilterInput,
): FilterEntry | null {
  const row = db
    .prepare<[string, string, string, string, number, number], FilterRow>(
      'UPDATE filters SET name = ?, kind = ?, value = ?, mode = ? WHERE id = ? AND owner_id = ? RETURNING *',
    )
    .get(input.name, input.kind, input.value, input.mode, id, userId)
  return row ? toFilter(row) : null
}

export function deleteFilter(db: Database, userId: number, id: number): boolean {
  return db.prepare('DELETE FROM filters WHERE id = ? AND owner_id = ?').run(id, userId).changes > 0
}

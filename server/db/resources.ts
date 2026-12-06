import type { Database } from 'better-sqlite3'
import type { ResourceRow, ResourceType } from './types'

// Bookable things (design §5). A resource is not a calendar; its availability comes from bookings.

export interface ResourceFields {
  name: string
  type: ResourceType
  location: string | null
  capacity: number | null
  description: string | null
  /** Whether a booking waits for a manager; true when omitted, as before migration 016. */
  requiresApproval?: boolean
}

/**
 * Creates a resource and its default rule "any authenticated user may book" in one transaction.
 * Managers are added to resource_acl by the caller.
 */
export function createResource(db: Database, fields: ResourceFields): ResourceRow {
  const create = db.transaction(() => {
    const row = db
      .prepare<[string, string, string | null, number | null, string | null, number], ResourceRow>(
        `INSERT INTO resources (name, type, location, capacity, description, requires_approval)
         VALUES (?, ?, ?, ?, ?, ?) RETURNING *`,
      )
      .get(
        fields.name,
        fields.type,
        fields.location,
        fields.capacity,
        fields.description,
        fields.requiresApproval === false ? 0 : 1,
      )!
    db.prepare(
      `INSERT INTO resource_acl (resource_id, principal_type, principal, "right")
       VALUES (?, 'authenticated', NULL, 'book')`,
    ).run(row.id)
    return row
  })
  return create.immediate()
}

export function getResource(db: Database, id: number): ResourceRow | null {
  return db.prepare<[number], ResourceRow>('SELECT * FROM resources WHERE id = ?').get(id) ?? null
}

/** Resources by name (then id); deactivated ones only with `includeInactive`. */
export function listResources(
  db: Database,
  options: { includeInactive?: boolean } = {},
): ResourceRow[] {
  const where = options.includeInactive ? '' : 'WHERE active = 1'
  return db
    .prepare<[], ResourceRow>(`SELECT * FROM resources ${where} ORDER BY name COLLATE NOCASE, id`)
    .all()
}

/** Changes the given fields (and `active`). Null when there is no such resource. */
export function updateResource(
  db: Database,
  id: number,
  patch: Partial<ResourceFields> & { active?: boolean },
): ResourceRow | null {
  const update = db.transaction(() => {
    const current = getResource(db, id)
    if (!current) return null
    const next = {
      name: patch.name ?? current.name,
      type: patch.type ?? current.type,
      location: patch.location === undefined ? current.location : patch.location,
      capacity: patch.capacity === undefined ? current.capacity : patch.capacity,
      description: patch.description === undefined ? current.description : patch.description,
      active: patch.active === undefined ? current.active : patch.active ? 1 : 0,
      requiresApproval:
        patch.requiresApproval === undefined
          ? current.requires_approval
          : patch.requiresApproval
            ? 1
            : 0,
    }
    return db
      .prepare<
        [string, string, string | null, number | null, string | null, number, number, number],
        ResourceRow
      >(
        `UPDATE resources SET name = ?, type = ?, location = ?, capacity = ?, description = ?,
           active = ?, requires_approval = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ? RETURNING *`,
      )
      .get(
        next.name,
        next.type,
        next.location,
        next.capacity,
        next.description,
        next.active,
        next.requiresApproval,
        id,
      )!
  })
  return update.immediate()
}

/** Stops new bookings; existing ones stay. Null when there is no such resource. */
export function deactivateResource(db: Database, id: number): ResourceRow | null {
  return updateResource(db, id, { active: false })
}

/** How many bookings of any state name the resource; one keeps it from being deleted. */
export function countResourceBookings(db: Database, id: number): number {
  return db
    .prepare<[number], { n: number }>(
      'SELECT COUNT(*) AS n FROM calendar_bookings WHERE resource_id = ?',
    )
    .get(id)!.n
}

/** Deletes the resource and its rules (ON DELETE CASCADE). The caller checked it has no bookings. */
export function deleteResourceRow(db: Database, id: number): boolean {
  return db.prepare('DELETE FROM resources WHERE id = ?').run(id).changes > 0
}

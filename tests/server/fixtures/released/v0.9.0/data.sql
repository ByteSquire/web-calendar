-- What v0.9.0 adds to a database (migration 018: view links, and the calendars an admin left out of
-- one). Applied after the data of v0.1.0 to v0.8.0 and the migrations, by
-- tests/server/db-upgrade-released.test.ts. alice (user 1) shares her view "Mine" (2) through a
-- link, and an admin left her calendar Work (1) out of it.
INSERT INTO calendar_links
  (id, user_id, collection_path, calendar_name, calendar_color, label, slug_hash, password_hash,
   last_used_at, level, reads_as, calendar_id, secret_sealed, view_id) VALUES
  (5, 1, NULL, NULL, NULL, 'My week',
   '5555555555555555555555555555555555555555555555555555555555555555',
   'scrypt$32768$8$1$c2FsdA$aGFzaA', '2026-12-10T07:30:00.000Z', 'read', 'maker', NULL,
   's1.1.DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD', 2);

INSERT INTO calendar_link_exclusions (link_id, calendar_id, created_at) VALUES
  (5, 1, '2026-12-10T08:00:00.000Z');

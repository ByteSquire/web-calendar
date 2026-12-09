-- What v0.8.0 adds to a database (migration 017: filters of the kind `recurring`). Applied after
-- the data of v0.1.0 to v0.7.0 and the migrations, by tests/server/db-upgrade-released.test.ts.
-- alice (user 1) hides her repeating events.
INSERT INTO filters (id, owner_id, name, kind, value, mode) VALUES
  (4, 1, 'Hide: Repeating events', 'recurring', 'recurring', 'hide');

# Released schemas

One folder per release that changed the database, named by its tag: the migrations **as they were
released** (`NNN_name.sql`) and `data.sql`, rows for the tables that release added (and any new
column it filled). `tests/server/db-upgrade-released.test.ts` uses them in two ways: it compares
each file byte for byte with `server/db/migrations/`, so a migration that has shipped cannot be
edited, and it builds the database that release left, fills it, and runs the current upgrade on it.

When you make a release whose migrations no earlier release had:

1. `mkdir tests/server/fixtures/released/<tag>`, copy the new migration files into it, and write
   its `data.sql` (insert rows that exercise the new tables, and that touch every constraint).
2. Add the tag to the list in the first `describe` and a `describe('updating from <tag>')` in the
   test, with the migrations that upgrade it (`leftBy('v0.1.0', 'v0.2.0', '<tag>')`).

Pending now: nothing. Every migration up to `018_view_links.sql` is released (`v0.4.0`
froze 014, `v0.6.0` 015, `v0.7.0` 016, `v0.8.0` 017, `v0.9.0` 018; `v0.5.0` added none). A new migration may be
edited until the release that carries it, and is frozen here then.

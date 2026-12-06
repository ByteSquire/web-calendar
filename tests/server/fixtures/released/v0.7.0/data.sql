-- What v0.7.0 adds to a database (migration 016: whether a resource's bookings wait for a
-- manager). Applied after the data of v0.1.0 to v0.6.0 and the migrations, by
-- tests/server/db-upgrade-released.test.ts. Room A (1) books without approval; the Van (2) keeps
-- the default, approval.
UPDATE resources SET requires_approval = 0 WHERE id = 1;

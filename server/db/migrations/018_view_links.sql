-- Calendar links get a second kind, the view link (design §8, "View links"): a link to a view of
-- its maker, which shows every calendar of the view the maker can read, as the view is at each
-- visit. Such a row has `view_id` and no calendar of its own (`collection_path`, `calendar_name`,
-- `calendar_color` and `calendar_id` NULL), and it always reads as its maker. SQLite cannot relax a
-- NOT NULL or add a CHECK in place, so the table is built anew with the same rows and ids, as in 017;
-- nothing refers to it yet. The links of a view are deleted, and audited, by the routes that delete
-- the view; the cascade is the net under them.
CREATE TABLE calendar_links_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  collection_path TEXT
    CHECK (
      collection_path IS NULL OR (
        length(collection_path) BETWEEN 5 AND 500
        AND substr(collection_path, 1, 1) = '/'
        AND substr(collection_path, -1) = '/'
        AND length(collection_path) - length(replace(collection_path, '/', '')) = 3
      )
    ),
  calendar_name TEXT CHECK (calendar_name IS NULL OR length(calendar_name) BETWEEN 1 AND 200),
  calendar_color TEXT
    CHECK (calendar_color IS NULL OR calendar_color GLOB '#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]'),
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 100),
  slug_hash TEXT NOT NULL UNIQUE CHECK (length(slug_hash) = 64 AND slug_hash NOT GLOB '*[^0-9a-f]*'),
  password_hash TEXT NOT NULL CHECK (password_hash GLOB 'scrypt$*'),
  last_used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  level TEXT NOT NULL DEFAULT 'read' CHECK (level IN ('read', 'free_busy')),
  reads_as TEXT NOT NULL DEFAULT 'maker' CHECK (reads_as IN ('maker', 'owner')),
  calendar_id INTEGER REFERENCES calendars (id) ON DELETE CASCADE,
  secret_sealed TEXT
    CHECK (secret_sealed IS NULL OR (length(secret_sealed) BETWEEN 20 AND 2000 AND secret_sealed GLOB 's1.*')),
  view_id INTEGER REFERENCES views (id) ON DELETE CASCADE,
  -- A link is to one calendar or to one view; a view link reads as its maker and is no link of a
  -- calendar of the access page.
  CHECK (
    (view_id IS NULL AND collection_path IS NOT NULL AND calendar_name IS NOT NULL)
    OR (
      view_id IS NOT NULL AND collection_path IS NULL AND calendar_name IS NULL
      AND calendar_color IS NULL AND calendar_id IS NULL AND reads_as = 'maker'
    )
  )
);

INSERT INTO calendar_links_new
  (id, user_id, collection_path, calendar_name, calendar_color, label, slug_hash, password_hash,
   last_used_at, created_at, updated_at, level, reads_as, calendar_id, secret_sealed)
SELECT id, user_id, collection_path, calendar_name, calendar_color, label, slug_hash, password_hash,
   last_used_at, created_at, updated_at, level, reads_as, calendar_id, secret_sealed
FROM calendar_links;

-- Ids are never used again (design §5), also those of links deleted before.
DELETE FROM sqlite_sequence WHERE name = 'calendar_links_new';
INSERT INTO sqlite_sequence (name, seq)
  SELECT 'calendar_links_new', seq FROM sqlite_sequence WHERE name = 'calendar_links';

DROP TABLE calendar_links;
ALTER TABLE calendar_links_new RENAME TO calendar_links;

CREATE INDEX calendar_links_user_id ON calendar_links (user_id);
CREATE INDEX calendar_links_calendar_id ON calendar_links (calendar_id);
CREATE INDEX calendar_links_view_id ON calendar_links (view_id);

CREATE TRIGGER calendar_links_touch AFTER UPDATE ON calendar_links
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE calendar_links SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
END;

-- The calendars an admin took out of a view link on the access page: the link no longer shows
-- them, even while the view holds them, until it is removed. Keyed by the calendar of the access
-- page, whatever path the view names it by.
CREATE TABLE calendar_link_exclusions (
  link_id INTEGER NOT NULL REFERENCES calendar_links (id) ON DELETE CASCADE,
  calendar_id INTEGER NOT NULL REFERENCES calendars (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (link_id, calendar_id)
);

CREATE INDEX calendar_link_exclusions_calendar_id ON calendar_link_exclusions (calendar_id);

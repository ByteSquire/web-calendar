-- Whether a booking of the resource waits for a manager (FR-19). 1, the default, is how every
-- resource worked before: each booking starts pending. With 0 a booking that overlaps no approved
-- and no pending booking is approved when it is made; one that does still waits for a manager.

ALTER TABLE resources ADD COLUMN requires_approval INTEGER NOT NULL DEFAULT 1
  CHECK (requires_approval IN (0, 1));

-- Company library, phase 4: Collections. A collection is a named group of
-- documents inside one space ("Investor pack"), kept in the order its makers
-- chose, so people can open, copy or share them together. It belongs to its
-- space for good, so its audience is the space's; each reader sees only the
-- documents in it they can see where those documents sit.
--
-- A collection is not an outside link: TaskFlow keeps no files and makes no
-- link for people outside the company. "Also linked from" stores nothing
-- (it is worked out when read), so it has nothing here.
--
-- Additive only: two new tables. No existing row or table is touched.
-- Archived and ended, never removed; plain foreign keys, nothing cascades into
-- the history.

CREATE TABLE IF NOT EXISTS library_collections (
  id          SERIAL PRIMARY KEY,
  space_id    INTEGER NOT NULL REFERENCES library_spaces(id),
  name        TEXT NOT NULL,                       -- never a web address (checked in code)
  description TEXT,                                -- never a web address (checked in code)
  position    INTEGER NOT NULL DEFAULT 0,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  archived_at TIMESTAMPTZ,
  archived_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  CHECK (length(btrim(name)) BETWEEN 1 AND 80)
);
CREATE INDEX IF NOT EXISTS library_collections_space ON library_collections (space_id, position, id) WHERE archived_at IS NULL;

-- the documents in a collection, in order. A document must sit in the
-- collection's space when it is added; one moved to another space later is
-- left out when the collection is read. Ended, never removed.
CREATE TABLE IF NOT EXISTS library_collection_items (
  id            SERIAL PRIMARY KEY,
  collection_id INTEGER NOT NULL REFERENCES library_collections(id),
  item_id       INTEGER NOT NULL REFERENCES library_items(id),
  position      INTEGER NOT NULL DEFAULT 0,
  added_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  added_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at      TIMESTAMPTZ,
  ended_by      INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS library_collection_items_live ON library_collection_items (collection_id, item_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS library_collection_items_order ON library_collection_items (collection_id, position, id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS library_collection_items_item ON library_collection_items (item_id) WHERE ended_at IS NULL;

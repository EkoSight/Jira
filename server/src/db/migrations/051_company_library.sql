-- Company library, phase 1: spaces, folders, documents as links, versions,
-- stars, each person's own recent list, recorded shares, flags for a space's
-- managers, and the history. Additive only. No space is created here: a super
-- admin makes them in the app.

CREATE TABLE IF NOT EXISTS library_spaces (
  id               SERIAL PRIMARY KEY,
  name             TEXT NOT NULL,
  description      TEXT,
  icon             TEXT,
  color            TEXT,                            -- a theme colour's name, never a hex value
  position         INTEGER NOT NULL DEFAULT 0,
  audience         TEXT NOT NULL DEFAULT 'LIMITED',
  everyone_can_add BOOLEAN NOT NULL DEFAULT FALSE,  -- read only while audience is EVERYONE
  expected_sharing TEXT NOT NULL DEFAULT 'RESTRICTED',
  source_url       TEXT,                            -- "Also in Drive"
  starter_key      TEXT UNIQUE,                     -- set only by the super admins' set-up
  archived_at      TIMESTAMPTZ,
  archived_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE library_spaces ADD CONSTRAINT library_spaces_audience_check
  CHECK (audience IN ('EVERYONE', 'LIMITED'));
ALTER TABLE library_spaces ADD CONSTRAINT library_spaces_expected_sharing_check
  CHECK (expected_sharing IN ('RESTRICTED', 'DOMAIN', 'ANYONE_WITH_LINK'));

-- who is in a space, and as what. A grant is ended, not removed, so who could
-- see what stays readable. A department is never a manager.
CREATE TABLE IF NOT EXISTS library_space_access (
  id            SERIAL PRIMARY KEY,
  space_id      INTEGER NOT NULL REFERENCES library_spaces(id),
  user_id       INTEGER REFERENCES users(id) ON DELETE CASCADE,
  department_id INTEGER REFERENCES departments(id) ON DELETE CASCADE,
  role          TEXT NOT NULL DEFAULT 'VIEW',
  granted_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  granted_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at      TIMESTAMPTZ,
  ended_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  end_reason    TEXT,
  CHECK ((user_id IS NULL) <> (department_id IS NULL)),
  CHECK (department_id IS NULL OR role <> 'MANAGE'),
  CHECK ((ended_at IS NULL) = (end_reason IS NULL))
);
ALTER TABLE library_space_access ADD CONSTRAINT library_space_access_role_check
  CHECK (role IN ('VIEW', 'ADD', 'MANAGE'));
ALTER TABLE library_space_access ADD CONSTRAINT library_space_access_end_reason_check
  CHECK (end_reason IN ('BY_MANAGER', 'SWITCHED_OFF', 'CONVERTED'));
CREATE UNIQUE INDEX IF NOT EXISTS library_space_access_user ON library_space_access (space_id, user_id)
  WHERE user_id IS NOT NULL AND ended_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS library_space_access_dept ON library_space_access (space_id, department_id)
  WHERE department_id IS NOT NULL AND ended_at IS NULL;
CREATE INDEX IF NOT EXISTS library_space_access_person ON library_space_access (user_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS library_space_access_department ON library_space_access (department_id) WHERE ended_at IS NULL;

-- folders sit in one space for good: the pair (id, space_id) ties a folder's
-- parent, and a document's folder, to the same space
CREATE TABLE IF NOT EXISTS library_folders (
  id          SERIAL PRIMARY KEY,
  space_id    INTEGER NOT NULL REFERENCES library_spaces(id),
  parent_id   INTEGER,
  name        TEXT NOT NULL,
  description TEXT,
  position    INTEGER NOT NULL DEFAULT 0,
  is_private  BOOLEAN NOT NULL DEFAULT FALSE,   -- "more private": only its own named people, inside the space's
  source_url  TEXT,                             -- "Also in Drive"
  archived_at TIMESTAMPTZ,
  archived_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, space_id),
  FOREIGN KEY (parent_id, space_id) REFERENCES library_folders (id, space_id),
  CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE INDEX IF NOT EXISTS library_folders_place ON library_folders (space_id, parent_id, position);

-- a more private folder's own list: named people only
CREATE TABLE IF NOT EXISTS library_folder_access (
  id         SERIAL PRIMARY KEY,
  folder_id  INTEGER NOT NULL REFERENCES library_folders(id),
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  granted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at   TIMESTAMPTZ,
  ended_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  end_reason TEXT,
  CHECK ((ended_at IS NULL) = (end_reason IS NULL))
);
ALTER TABLE library_folder_access ADD CONSTRAINT library_folder_access_end_reason_check
  CHECK (end_reason IN ('BY_MANAGER', 'SWITCHED_OFF'));
CREATE UNIQUE INDEX IF NOT EXISTS library_folder_access_user ON library_folder_access (folder_id, user_id)
  WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS library_folder_access_person ON library_folder_access (user_id) WHERE ended_at IS NULL;

-- a document: what people talk about ("the investor deck"); its versions hold the links.
-- Archived is archived_at, not a status, so restoring brings back the status it had.
CREATE TABLE IF NOT EXISTS library_items (
  id                 SERIAL PRIMARY KEY,
  space_id           INTEGER NOT NULL REFERENCES library_spaces(id),
  folder_id          INTEGER,
  title              TEXT NOT NULL,
  description        TEXT,
  kind               TEXT NOT NULL DEFAULT 'OTHER',   -- checked in code against shared/libraryKinds.js
  tags               TEXT[] NOT NULL DEFAULT '{}',
  status             TEXT NOT NULL DEFAULT 'CURRENT',
  owner_user_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  source_sharing     TEXT NOT NULL DEFAULT 'UNKNOWN',
  source_sharing_how TEXT,                            -- who said so: a person, or the link's own address
  source_sharing_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  source_sharing_at  TIMESTAMPTZ,
  counterparty       TEXT,
  reference_no       TEXT,
  jurisdiction       TEXT,
  signed_on          DATE,
  filed_on           DATE,
  effective_on       DATE,
  granted_on         DATE,
  expires_on         DATE,
  review_on          DATE,
  notice_days        INTEGER CHECK (notice_days IS NULL OR notice_days BETWEEN 0 AND 3650),
  details            JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_featured        BOOLEAN NOT NULL DEFAULT FALSE,
  featured_position  INTEGER,
  created_by         INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  archived_at        TIMESTAMPTZ,
  archived_by        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (folder_id, space_id) REFERENCES library_folders (id, space_id)
);
ALTER TABLE library_items ADD CONSTRAINT library_items_status_check
  CHECK (status IN ('DRAFT', 'CURRENT'));
ALTER TABLE library_items ADD CONSTRAINT library_items_source_sharing_check
  CHECK (source_sharing IN ('UNKNOWN', 'RESTRICTED', 'DOMAIN', 'ANYONE_WITH_LINK', 'PUBLIC'));
ALTER TABLE library_items ADD CONSTRAINT library_items_source_sharing_how_check
  CHECK (source_sharing_how IN ('PERSON', 'ADDRESS'));
CREATE INDEX IF NOT EXISTS library_items_place ON library_items (space_id, folder_id) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS library_items_expires ON library_items (expires_on) WHERE expires_on IS NOT NULL AND archived_at IS NULL;
CREATE INDEX IF NOT EXISTS library_items_review ON library_items (review_on) WHERE review_on IS NOT NULL AND archived_at IS NULL;
CREATE INDEX IF NOT EXISTS library_items_owner ON library_items (owner_user_id) WHERE archived_at IS NULL;

-- each version of a document; at most one is current (superseded_at IS NULL),
-- and a withdrawn version is never the current one
CREATE TABLE IF NOT EXISTS library_versions (
  id               SERIAL PRIMARY KEY,
  item_id          INTEGER NOT NULL REFERENCES library_items(id),
  version_no       INTEGER NOT NULL,
  label            TEXT,
  note             TEXT,
  url              TEXT,
  link_type        TEXT,             -- from shared/libraryLinks.js, worked out when saved
  match_key        TEXT,             -- e.g. 'google:<id>', to find the same file again
  file_id          INTEGER,          -- phase 2 adds its foreign key; phase 1's API never accepts it
  added_by         INTEGER REFERENCES users(id) ON DELETE SET NULL,
  added_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  superseded_at    TIMESTAMPTZ,
  superseded_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  withdrawn_at     TIMESTAMPTZ,
  withdrawn_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  withdrawn_reason TEXT,
  UNIQUE (item_id, version_no),
  CHECK (url IS NOT NULL OR file_id IS NOT NULL),
  CHECK (withdrawn_at IS NULL OR superseded_at IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS library_versions_current ON library_versions (item_id) WHERE superseded_at IS NULL;
CREATE INDEX IF NOT EXISTS library_versions_match ON library_versions (match_key)
  WHERE match_key IS NOT NULL AND withdrawn_at IS NULL;

CREATE TABLE IF NOT EXISTS library_stars (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id    INTEGER NOT NULL REFERENCES library_items(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, item_id)
);

-- one row per person, document and day: feeds that person's own Recent.
-- Rows older than 90 days are cleared by the nightly sweep.
CREATE TABLE IF NOT EXISTS library_opens (
  item_id  INTEGER NOT NULL REFERENCES library_items(id),
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day      DATE NOT NULL,
  opens    INTEGER NOT NULL DEFAULT 0,
  copies   INTEGER NOT NULL DEFAULT 0,
  first_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (item_id, user_id, day)
);
CREATE INDEX IF NOT EXISTS library_opens_person ON library_opens (user_id, last_at DESC);
CREATE INDEX IF NOT EXISTS library_opens_day ON library_opens (day);

-- "Recorded as sent by you. TaskFlow did not send anything."
CREATE TABLE IF NOT EXISTS library_share_claims (
  id         SERIAL PRIMARY KEY,
  item_id    INTEGER NOT NULL REFERENCES library_items(id),
  version_id INTEGER REFERENCES library_versions(id),
  channel    TEXT NOT NULL,
  recipient  TEXT,
  note       TEXT,
  shared_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  shared_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE library_share_claims ADD CONSTRAINT library_share_claims_channel_check
  CHECK (channel IN ('EMAIL', 'WHATSAPP', 'LINKEDIN', 'IN_PERSON', 'CALL', 'OTHER'));
CREATE INDEX IF NOT EXISTS library_share_claims_item ON library_share_claims (item_id, shared_at DESC);

-- what a space's managers should look at: access that changed from outside
-- the Library, the same file in a wider place, and (1b) reports from people
CREATE TABLE IF NOT EXISTS library_flags (
  id              SERIAL PRIMARY KEY,
  space_id        INTEGER NOT NULL REFERENCES library_spaces(id),
  folder_id       INTEGER REFERENCES library_folders(id),
  item_id         INTEGER REFERENCES library_items(id),
  other_item_id   INTEGER REFERENCES library_items(id),   -- the copy in a wider place
  kind            TEXT NOT NULL,
  subject_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reason          TEXT,                                    -- a report's choice, checked in code
  note            TEXT,
  raised_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  raised_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at     TIMESTAMPTZ,
  resolved_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  resolution      TEXT
);
ALTER TABLE library_flags ADD CONSTRAINT library_flags_kind_check
  CHECK (kind IN ('ACCESS_GAINED_BY_DEPARTMENT', 'ACCESS_LOST_BY_DEPARTMENT', 'MEMBER_SWITCHED_OFF', 'MEMBER_ACCOUNT_RESET', 'SAME_FILE_WIDER', 'REPORTED'));
CREATE INDEX IF NOT EXISTS library_flags_open ON library_flags (space_id, raised_at DESC) WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS library_flags_item ON library_flags (item_id) WHERE item_id IS NOT NULL;

-- the history. It only grows, so it holds plain ids and no foreign keys to
-- library rows; the actor column follows crm_audit_events. It never holds a
-- document's address or a place's name: names are looked up when it is read.
CREATE TABLE IF NOT EXISTS library_activity (
  id         BIGSERIAL PRIMARY KEY,
  space_id   INTEGER,
  folder_id  INTEGER,
  item_id    INTEGER,
  version_id INTEGER,
  actor_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action     TEXT NOT NULL,
  detail     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS library_activity_space ON library_activity (space_id, created_at DESC);
CREATE INDEX IF NOT EXISTS library_activity_item ON library_activity (item_id, created_at DESC);

CREATE TRIGGER library_activity_append_only
  BEFORE UPDATE OR DELETE ON library_activity
  FOR EACH ROW EXECUTE PROCEDURE taskflow_append_only();

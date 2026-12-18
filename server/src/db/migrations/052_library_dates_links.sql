-- Company library, phase 3: the library where the work is. Reminders for
-- dates ("Remind me" can be set on a document), key dates for patents and
-- trademarks, the people who also get a document's date reminders, and links
-- from a document to the records it is used on.
--
-- Additive only: three new tables, and one CHECK widened keeping every value
-- 039 allows. No existing row is touched. TaskFlow keeps no files, phase 2
-- (outside links) was skipped and "Who opened it" is not built, so nothing
-- here is about either.

-- "Remind me" on a library document: the record types widen, keeping every old one
ALTER TABLE personal_reminders DROP CONSTRAINT IF EXISTS personal_reminders_entity_type_check;
ALTER TABLE personal_reminders ADD CONSTRAINT personal_reminders_entity_type_check
  CHECK (entity_type IN ('TASK', 'LEAD', 'DEAL', 'APPLICATION', 'MEETING', 'ACCOUNT', 'KEY_RESULT', 'OBJECTIVE', 'PROJECT', 'TODO', 'LIBRARY_ITEM'));

-- key dates of a patent or trademark (an office action's reply, a hearing, a
-- renewal), each with its own reminder. Ended, never removed; done when dealt with.
CREATE TABLE IF NOT EXISTS library_item_dates (
  id          SERIAL PRIMARY KEY,
  item_id     INTEGER NOT NULL REFERENCES library_items(id),
  kind        TEXT NOT NULL,
  due_on      DATE NOT NULL,
  remind_days INTEGER NOT NULL DEFAULT 14 CHECK (remind_days BETWEEN 0 AND 365),
  note        TEXT,                                   -- never a web address (checked in code)
  done_at     TIMESTAMPTZ,
  done_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at    TIMESTAMPTZ,
  ended_by    INTEGER REFERENCES users(id) ON DELETE SET NULL
);
ALTER TABLE library_item_dates ADD CONSTRAINT library_item_dates_kind_check
  CHECK (kind IN ('FILING', 'EXAMINATION', 'REPLY_DUE', 'HEARING', 'RENEWAL', 'FEE_DUE', 'OTHER'));
CREATE INDEX IF NOT EXISTS library_item_dates_item ON library_item_dates (item_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS library_item_dates_due ON library_item_dates (due_on) WHERE ended_at IS NULL AND done_at IS NULL;

-- people who also get a document's date reminders (each adds only themselves).
-- Being on this list never lets anyone see the document: every reminder is
-- checked against where the document sits before it is sent.
CREATE TABLE IF NOT EXISTS library_item_watchers (
  item_id    INTEGER NOT NULL REFERENCES library_items(id),
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  added_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  added_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at   TIMESTAMPTZ,
  PRIMARY KEY (item_id, user_id)
);
CREATE INDEX IF NOT EXISTS library_item_watchers_person ON library_item_watchers (user_id) WHERE ended_at IS NULL;

-- "Where it's used": a document linked to a record. Shown only to people who
-- can see both. Ended, never removed.
CREATE TABLE IF NOT EXISTS library_item_links (
  id          SERIAL PRIMARY KEY,
  item_id     INTEGER NOT NULL REFERENCES library_items(id),
  entity_type TEXT NOT NULL,
  entity_id   INTEGER NOT NULL,
  added_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  added_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at    TIMESTAMPTZ,
  ended_by    INTEGER REFERENCES users(id) ON DELETE SET NULL
);
ALTER TABLE library_item_links ADD CONSTRAINT library_item_links_entity_type_check
  CHECK (entity_type IN ('ACCOUNT', 'LEAD', 'DEAL', 'APPLICATION', 'PROJECT', 'OBJECTIVE', 'KEY_RESULT', 'TASK', 'MEETING'));
CREATE UNIQUE INDEX IF NOT EXISTS library_item_links_live ON library_item_links (item_id, entity_type, entity_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS library_item_links_record ON library_item_links (entity_type, entity_id) WHERE ended_at IS NULL;

-- Post-event feedback (umpan balik), Dec 2026. ANONYMOUS BY DESIGN (user decision 6 Dec 2026):
-- a response holds the event, the day it was sent, a 1-5 rating and two optional texts. Nothing else: no email, name,
-- IP address, user agent, registration id or exact time, so a response can never be linked to a person.
-- WITHOUT ROWID: rows are stored in the order of their random id, so not even the insertion order is kept.
-- events.feedback_open is the admin switch at /admin/settings (default 0 = the public page refuses answers).
ALTER TABLE events ADD COLUMN feedback_open INTEGER NOT NULL DEFAULT 0 CHECK (feedback_open IN (0, 1));

CREATE TABLE feedback_responses (
  id TEXT PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id),
  submitted_on TEXT NOT NULL,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  organizer_note TEXT CHECK (organizer_note IS NULL OR length(organizer_note) <= 2000),
  speaker_note TEXT CHECK (speaker_note IS NULL OR length(speaker_note) <= 2000)
) WITHOUT ROWID;

CREATE INDEX idx_feedback_event ON feedback_responses(event_id, submitted_on);

-- Invitation email to the feedback form: new email_log kind 'feedback_invite' (outbox rule: every email has its row).
-- SQLite cannot alter a CHECK, so email_log is rebuilt with the same columns and primary key (nothing references it).
CREATE TABLE email_log_new (
  registration_id TEXT NOT NULL REFERENCES registrations(id),
  kind TEXT NOT NULL CHECK (kind IN ('confirmation', 'payment_instructions', 'reminder', 'expired', 'membership_pending', 'feedback_invite')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  provider_id TEXT,
  sent_at TEXT,
  last_error TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (registration_id, kind)
);

INSERT INTO email_log_new (registration_id, kind, status, attempts, provider_id, sent_at, last_error, updated_at)
SELECT registration_id, kind, status, attempts, provider_id, sent_at, last_error, updated_at FROM email_log;

DROP TABLE email_log;

ALTER TABLE email_log_new RENAME TO email_log;

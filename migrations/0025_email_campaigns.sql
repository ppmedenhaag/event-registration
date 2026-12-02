-- One-off email campaigns to all registrants of an event (first use: the final reminder "pengingat akhir", Dec 2026).
-- A campaign is tested on panitia with sample data, one design is approved, then sent in waves (pilot, members,
-- non-members) and per registration. See draft-email/plan-pengingat-akhir.md and app/lib/campaigns.server.ts.
--
-- Deliberately NO foreign keys to registrations/participants: the existing delete paths (admin delete, self-service
-- cancel/edit, guests, retention purge) must never fail because of these rows. They are cleaned up explicitly in
-- deleteRegistration, cancelOwnRegistration, updateOwnRegistration and purgeEvent instead.

CREATE TABLE email_campaigns (
  id TEXT PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id),
  template TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'sending', 'paused', 'done')),
  approved_variant TEXT CHECK (approved_variant IN ('a', 'b', 'c')),
  approved_version TEXT,
  approved_by TEXT,
  approved_at TEXT,
  -- Panitia addresses for test sends, one per line (committee data, not participant data).
  test_recipients TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- One email = one row. Live rows point at a registration (at most one per campaign; a resend reuses the row),
-- test rows carry a panitia address instead (one per address + design + content version).
CREATE TABLE email_campaign_deliveries (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES email_campaigns(id),
  registration_id TEXT,
  test_address TEXT,
  wave TEXT NOT NULL CHECK (wave IN ('test', 'pilot', 'member', 'non_member', 'single')),
  variant TEXT NOT NULL CHECK (variant IN ('a', 'b', 'c')),
  version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'failed', 'skipped')),
  attempts INTEGER NOT NULL DEFAULT 0,
  send_count INTEGER NOT NULL DEFAULT 0,
  provider_id TEXT,
  sent_at TEXT,
  last_error TEXT,
  -- What the provider reported afterwards for the latest send (Resend webhook): delivered | delayed | bounced | complained.
  delivery_status TEXT CHECK (delivery_status IN ('delivered', 'delayed', 'bounced', 'complained')),
  delivery_detail TEXT,
  delivery_at TEXT,
  queued_by TEXT NOT NULL,
  queued_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((registration_id IS NULL) = (test_address IS NOT NULL))
);
CREATE UNIQUE INDEX ux_ecd_reg ON email_campaign_deliveries(campaign_id, registration_id) WHERE registration_id IS NOT NULL;
CREATE UNIQUE INDEX ux_ecd_test ON email_campaign_deliveries(campaign_id, lower(test_address), variant, version) WHERE test_address IS NOT NULL;
CREATE INDEX ix_ecd_queue ON email_campaign_deliveries(campaign_id, status, wave, queued_at);
CREATE INDEX ix_ecd_provider ON email_campaign_deliveries(provider_id);

-- Which participant's QR code went out in which (live) email.
CREATE TABLE email_campaign_tickets (
  delivery_id TEXT NOT NULL,
  participant_id TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (delivery_id, participant_id)
);
CREATE INDEX ix_ect_participant ON email_campaign_tickets(participant_id);

INSERT INTO email_campaigns (id, event_id, template, created_at, updated_at)
SELECT 'pengingat-akhir-2026', id, 'event_reminder', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM events WHERE slug = 'kajian-aisah-dahlan-2026';

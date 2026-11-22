-- Free event: an admin can accept a registration that claimed membership as a NON-member (the claim could not be validated).
-- These columns remember that the registrant originally claimed membership, so the QR email can say so (the cron renders
-- it later from DB state) and the committee can see who did it. No personal data. NULL = never converted.
ALTER TABLE registrations ADD COLUMN converted_from_member_at TEXT;
ALTER TABLE registrations ADD COLUMN converted_by TEXT;

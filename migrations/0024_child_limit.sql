-- Optional limit on balita + anak per event (one number for both age groups, members and non-members together).
-- NULL = no limit (default). The number in use is derived from registrations (people - seats), so nothing is backfilled.
-- An admin edits it at /admin/settings; it can never be saved below the number already registered.
ALTER TABLE events ADD COLUMN quota_children INTEGER CHECK (quota_children IS NULL OR quota_children BETWEEN 0 AND 1000);

-- Never store plaintext public link tokens in Postgres; store SHA-256 hashes only in public_links.
ALTER TABLE certificates DROP COLUMN IF EXISTS verify_link_token;

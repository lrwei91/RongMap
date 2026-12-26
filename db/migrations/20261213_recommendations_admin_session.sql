BEGIN;
ALTER TABLE recommendation_feeds DROP COLUMN IF EXISTS read_secret_hash;
COMMIT;

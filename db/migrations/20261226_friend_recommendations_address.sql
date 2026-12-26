BEGIN;
ALTER TABLE friend_recommendations
  ADD COLUMN IF NOT EXISTS address text CHECK (address IS NULL OR length(address) BETWEEN 1 AND 200),
  ADD COLUMN IF NOT EXISTS latitude double precision CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  ADD COLUMN IF NOT EXISTS longitude double precision CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180);
COMMIT;

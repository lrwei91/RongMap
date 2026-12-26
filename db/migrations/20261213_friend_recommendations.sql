BEGIN;
CREATE TABLE IF NOT EXISTS recommendation_feeds (
  space_id text NOT NULL, owner_id text NOT NULL,
  read_secret_hash text NOT NULL CHECK (read_secret_hash ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (space_id,owner_id),
  FOREIGN KEY (space_id,owner_id) REFERENCES space_members(space_id,user_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS friend_recommendations (
  space_id text NOT NULL, owner_id text NOT NULL, video_id text NOT NULL CHECK (video_id ~ '^[0-9]{5,30}$'),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  shop_name text NOT NULL CHECK (length(shop_name) BETWEEN 1 AND 100),
  status text NOT NULL CHECK (status IN ('verified','pending','event')),
  clue text NOT NULL CHECK (length(clue)<=700),
  shared_on date NOT NULL, changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id,owner_id,video_id),
  FOREIGN KEY (space_id,owner_id) REFERENCES recommendation_feeds(space_id,owner_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS friend_recommendations_feed_order_idx ON friend_recommendations(space_id,owner_id,shared_on DESC,video_id DESC);
COMMIT;

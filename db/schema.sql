-- Dedicated RongMap database. Apply as its owner; the Node service uses a DML-only role.
CREATE TABLE spaces (
  id text PRIMARY KEY,
  name text NOT NULL,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE profiles (
  id text PRIMARY KEY,
  username text UNIQUE NOT NULL,
  name text NOT NULL,
  wechat_hash text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE space_members (
  space_id text NOT NULL REFERENCES spaces(id),
  user_id text NOT NULL REFERENCES profiles(id),
  role text NOT NULL CHECK (role IN ('admin','member')),
  invited_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id,user_id)
);
CREATE INDEX space_members_user_idx ON space_members (user_id,created_at);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  space_id text NOT NULL,
  user_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  FOREIGN KEY (space_id,user_id) REFERENCES space_members ON DELETE CASCADE
);
CREATE INDEX sessions_member_idx ON sessions (space_id,user_id,expires_at);
CREATE INDEX sessions_expiry_idx ON sessions (expires_at);

CREATE TABLE locations (
  id text PRIMARY KEY,
  space_id text NOT NULL REFERENCES spaces(id),
  name text NOT NULL,
  address text,
  reason text,
  category text NOT NULL,
  latitude double precision CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision CHECK (longitude BETWEEN -180 AND 180),
  source_id text,
  source_type text,
  source_platform text,
  source_content text,
  match_type text,
  poi_type text,
  normalized_address text,
  city text,
  district text,
  confidence double precision,
  rule_decision jsonb,
  version integer NOT NULL CHECK (version > 0),
  created_by text,
  created_by_name text,
  updated_by text,
  deleted_by text,
  deleted_by_name text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  deleted_at timestamptz,
  UNIQUE (space_id,id)
);
CREATE INDEX locations_active_idx ON locations (space_id,created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX locations_trash_idx ON locations (space_id,deleted_at DESC) WHERE deleted_at IS NOT NULL;

CREATE TABLE tags (
  id text PRIMARY KEY,
  space_id text NOT NULL REFERENCES spaces(id),
  name text NOT NULL,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (space_id,id),
  UNIQUE (space_id,name)
);
CREATE TABLE location_tags (
  space_id text NOT NULL,
  location_id text NOT NULL,
  tag_id text NOT NULL,
  PRIMARY KEY (location_id,tag_id),
  FOREIGN KEY (space_id,location_id) REFERENCES locations (space_id,id) ON DELETE CASCADE,
  FOREIGN KEY (space_id,tag_id) REFERENCES tags (space_id,id) ON DELETE CASCADE
);
CREATE INDEX location_tags_tag_idx ON location_tags (tag_id);

CREATE TABLE trips (
  id text PRIMARY KEY,
  space_id text NOT NULL REFERENCES spaces(id),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  start_date text,
  status text NOT NULL DEFAULT 'draft',
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by text,
  updated_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  roadbook jsonb
);
CREATE INDEX trips_active_idx ON trips (space_id,updated_at DESC) WHERE deleted_at IS NULL;
CREATE TABLE trip_days (
  id text PRIMARY KEY,
  trip_id text NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  day_index integer NOT NULL,
  visit_date text,
  title text NOT NULL,
  UNIQUE (trip_id,day_index)
);
CREATE TABLE trip_items (
  id text PRIMARY KEY,
  day_id text NOT NULL REFERENCES trip_days(id) ON DELETE CASCADE,
  location_id text REFERENCES locations(id) ON DELETE SET NULL,
  sort_order integer NOT NULL,
  start_time text,
  end_time text,
  note text NOT NULL,
  location_name text NOT NULL,
  location_address text NOT NULL,
  category text NOT NULL,
  latitude double precision,
  longitude double precision
);
CREATE INDEX trip_items_day_idx ON trip_items (day_id,sort_order);
CREATE INDEX trip_items_location_idx ON trip_items (location_id);
CREATE TABLE activity_logs (
  id text PRIMARY KEY,
  space_id text NOT NULL REFERENCES spaces(id),
  actor_id text,
  actor_name text,
  action text NOT NULL,
  target_name text NOT NULL,
  summary text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX activity_space_idx ON activity_logs (space_id,created_at DESC);
CREATE TABLE share_links (
  id text PRIMARY KEY,
  space_id text NOT NULL REFERENCES spaces(id),
  token_hash text UNIQUE NOT NULL,
  label text NOT NULL,
  scope text NOT NULL CHECK (scope IN ('space','trip')),
  trip_id text REFERENCES trips(id),
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  last_accessed_at timestamptz,
  CHECK ((scope='trip') = (trip_id IS NOT NULL))
);
CREATE INDEX share_links_space_idx ON share_links (space_id,created_at DESC);
CREATE TABLE location_comments (
  id text PRIMARY KEY,
  space_id text NOT NULL,
  location_id text NOT NULL,
  owner_id text NOT NULL,
  author_name text NOT NULL,
  content text NOT NULL CHECK (length(content) BETWEEN 1 AND 240),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (space_id,location_id) REFERENCES locations (space_id,id) ON DELETE CASCADE
);
CREATE INDEX location_comments_location_idx ON location_comments (location_id,created_at);
CREATE TABLE comment_likes (
  comment_id text NOT NULL REFERENCES location_comments(id) ON DELETE CASCADE,
  owner_id text NOT NULL,
  PRIMARY KEY (comment_id,owner_id)
);

CREATE TABLE IF NOT EXISTS recommendation_feeds (
  space_id text NOT NULL, owner_id text NOT NULL,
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
  deleted_at timestamptz,
  address text CHECK (address IS NULL OR length(address) BETWEEN 1 AND 200),
  latitude double precision CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  longitude double precision CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
  PRIMARY KEY (space_id,owner_id,video_id),
  FOREIGN KEY (space_id,owner_id) REFERENCES recommendation_feeds(space_id,owner_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS friend_recommendations_feed_order_idx ON friend_recommendations(space_id,owner_id,shared_on DESC,video_id DESC);
CREATE INDEX IF NOT EXISTS friend_recommendations_active_order_idx ON friend_recommendations(space_id,owner_id,shared_on DESC,video_id DESC) WHERE deleted_at IS NULL;

BEGIN;
ALTER TABLE friend_recommendations
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
CREATE INDEX IF NOT EXISTS friend_recommendations_active_order_idx
  ON friend_recommendations(space_id,owner_id,shared_on DESC,video_id DESC)
  WHERE deleted_at IS NULL;
DO $$BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'web-map') THEN
    GRANT UPDATE (deleted_at, changed_at) ON TABLE public.friend_recommendations TO "web-map";
  END IF;
END$$;
COMMIT;

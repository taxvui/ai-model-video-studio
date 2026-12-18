-- 0002_social_media.sql (Cloudflare D1 / SQLite)
-- Stores remote-only video reference URLs scanned from TikTok, Facebook, and Instagram.
-- Image references scanned from social platforms are stored in `atlas_assets` with `atlas_kind = 'model'`,
-- `source_name IN ('tiktok', 'facebook', 'instagram')`, and `mirror_status = 'remote_only'`.

CREATE TABLE IF NOT EXISTS social_videos (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('tiktok', 'facebook', 'instagram')),
  external_code TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  author_handle TEXT NOT NULL DEFAULT '',
  source_post_url TEXT NOT NULL DEFAULT '',
  remote_video_url TEXT NOT NULL,
  remote_thumb_url TEXT,
  mime_type TEXT NOT NULL DEFAULT 'video/mp4',
  width INTEGER,
  height INTEGER,
  duration_seconds REAL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  raw_metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_social_videos_platform
  ON social_videos(user_id, platform, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_social_videos_code
  ON social_videos(platform, external_code);

CREATE INDEX IF NOT EXISTS idx_atlas_kind_source
  ON atlas_assets(atlas_kind, source_name, created_at DESC);

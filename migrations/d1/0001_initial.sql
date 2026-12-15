-- AI Model & Video Studio — D1 / SQLite Initial Schema (0001)

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'creator' CHECK (role IN ('admin', 'creator')),
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);

CREATE TABLE IF NOT EXISTS atlas_assets (
  id TEXT PRIMARY KEY,
  atlas_kind TEXT NOT NULL CHECK (atlas_kind IN ('face', 'model', 'outfit', 'pose')),
  external_code TEXT NOT NULL,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  sub_category TEXT NOT NULL DEFAULT '',
  gender_presentation TEXT NOT NULL DEFAULT 'unspecified',
  hair_key TEXT NOT NULL DEFAULT '',
  hair_style TEXT NOT NULL DEFAULT '',
  color_key TEXT NOT NULL DEFAULT '',
  material_key TEXT NOT NULL DEFAULT '',
  season_key TEXT NOT NULL DEFAULT '',
  style_tags_json TEXT NOT NULL DEFAULT '[]',
  pose_action TEXT NOT NULL DEFAULT '',
  angles_json TEXT NOT NULL DEFAULT '[]',
  names_json TEXT NOT NULL DEFAULT '{}',
  width INTEGER,
  height INTEGER,
  expected_bytes INTEGER,
  remote_thumb_url TEXT,
  remote_full_url TEXT,
  storage_thumb_key TEXT,
  storage_full_key TEXT,
  mirror_status TEXT NOT NULL DEFAULT 'remote_only' CHECK (mirror_status IN ('remote_only', 'mirrored', 'missing_upstream', 'error')),
  source_name TEXT NOT NULL DEFAULT '',
  license TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL DEFAULT '',
  raw_metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_atlas_kind_cat ON atlas_assets(atlas_kind, category, hair_key, color_key);
CREATE INDEX IF NOT EXISTS idx_atlas_code ON atlas_assets(external_code);

CREATE TABLE IF NOT EXISTS user_assets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  asset_kind TEXT NOT NULL CHECK (asset_kind IN ('face', 'model', 'outfit', 'accessory', 'pose', 'product', 'generated_image', 'generated_video', 'cropped_frame')),
  label TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_user_assets_user ON user_assets(user_id, asset_kind, created_at DESC);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  brand_name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  highlights_json TEXT NOT NULL DEFAULT '[]',
  exact_colors TEXT NOT NULL DEFAULT '',
  exact_materials TEXT NOT NULL DEFAULT '',
  brand_colors_json TEXT NOT NULL DEFAULT '[]',
  preserve_packaging INTEGER NOT NULL DEFAULT 1,
  preserve_logo_text INTEGER NOT NULL DEFAULT 1,
  reference_asset_ids_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_products_user ON products(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS character_profiles (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  character_code TEXT NOT NULL,
  name TEXT NOT NULL,
  primary_face_ref TEXT NOT NULL,
  full_body_ref TEXT,
  identity_description TEXT NOT NULL DEFAULT '',
  hair_style TEXT NOT NULL DEFAULT '',
  hair_color TEXT NOT NULL DEFAULT '',
  distinguishing_features TEXT NOT NULL DEFAULT '',
  default_outfit_ref TEXT,
  style_preset TEXT NOT NULL DEFAULT 'commercial',
  attribute_locks_json TEXT NOT NULL DEFAULT '{"face":true,"hair":true,"outfit":true,"style":false}',
  reference_refs_json TEXT NOT NULL DEFAULT '[]',
  approved_output_asset_ids_json TEXT NOT NULL DEFAULT '[]',
  use_approved_outputs_as_ref INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_characters_user ON character_profiles(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS video_ideas (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_job_id TEXT,
  source_asset_id TEXT,
  character_id TEXT,
  product_id TEXT,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  goal TEXT NOT NULL,
  target_audience TEXT NOT NULL,
  scene_setting TEXT NOT NULL,
  model_action TEXT NOT NULL,
  product_interaction TEXT NOT NULL,
  camera_angle TEXT NOT NULL,
  camera_movement TEXT NOT NULL,
  lighting TEXT NOT NULL,
  duration_seconds INTEGER NOT NULL,
  recommended_aspect_ratio TEXT NOT NULL,
  prompt_vi TEXT NOT NULL,
  prompt_en TEXT NOT NULL,
  negative_prompt TEXT NOT NULL DEFAULT '',
  first_frame_suggestion TEXT NOT NULL DEFAULT '',
  last_frame_suggestion TEXT NOT NULL DEFAULT '',
  voiceover_script TEXT NOT NULL DEFAULT '',
  cta TEXT NOT NULL DEFAULT '',
  storyboard_json TEXT NOT NULL DEFAULT '[]',
  stitching_guide TEXT NOT NULL DEFAULT '',
  is_saved INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_video_ideas_user ON video_ideas(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS collections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS collection_items (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_type TEXT NOT NULL CHECK (item_type IN ('asset', 'idea', 'job')),
  item_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS generation_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_type TEXT NOT NULL CHECK (job_type IN ('image', 'image_series', 'video_i2v', 'video_t2v')),
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  idempotency_key TEXT,
  structured_prompt_json TEXT NOT NULL DEFAULT '{}',
  prompt_text TEXT NOT NULL DEFAULT '',
  negative_prompt TEXT NOT NULL DEFAULT '',
  reference_assets_json TEXT NOT NULL DEFAULT '[]',
  options_json TEXT NOT NULL DEFAULT '{}',
  aspect_ratio TEXT NOT NULL DEFAULT '9:16',
  requested_resolution TEXT NOT NULL DEFAULT 'Auto',
  actual_resolution TEXT,
  output_count INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'validating', 'submitting', 'processing', 'downloading', 'completed', 'failed', 'cancelled')),
  progress_pct INTEGER NOT NULL DEFAULT 0,
  provider_task_ids_json TEXT NOT NULL DEFAULT '[]',
  estimated_cost_usd REAL,
  actual_cost_usd REAL,
  error_code TEXT,
  error_message TEXT,
  error_detail_json TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  next_poll_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_jobs_user_created ON generation_jobs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_status_poll ON generation_jobs(status, next_poll_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_user_idempotency ON generation_jobs(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS generation_job_items (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES generation_jobs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_index INTEGER NOT NULL,
  provider_task_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'validating', 'submitting', 'processing', 'downloading', 'completed', 'failed', 'cancelled')),
  output_asset_id TEXT REFERENCES user_assets(id) ON DELETE SET NULL,
  mime_type TEXT,
  actual_width INTEGER,
  actual_height INTEGER,
  duration_seconds REAL,
  provider_result_url TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_job_items_job ON generation_job_items(job_id, item_index);

CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  bucket_key TEXT PRIMARY KEY,
  window_start_ms INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0
);

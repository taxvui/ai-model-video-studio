-- AI Model & Video Studio — Switch Pose & Costume remote URLs to official GitHub Pages CDN
-- Preserves all Portrait Atlas URLs on https://ai-portrait-gallery.pages.dev/img/{thumb,full}/...

UPDATE atlas_assets
SET
  remote_thumb_url = REPLACE(
    remote_thumb_url,
    'https://raw.githubusercontent.com/viberesource/RuiC-PoseAtlas/main/',
    'https://hruiccc.github.io/RuiC-PoseAtlas/'
  ),
  remote_full_url = REPLACE(
    remote_full_url,
    'https://raw.githubusercontent.com/viberesource/RuiC-PoseAtlas/main/',
    'https://hruiccc.github.io/RuiC-PoseAtlas/'
  ),
  angles_json = REPLACE(
    angles_json,
    'https://raw.githubusercontent.com/viberesource/RuiC-PoseAtlas/main/',
    'https://hruiccc.github.io/RuiC-PoseAtlas/'
  )
WHERE
  remote_thumb_url LIKE 'https://raw.githubusercontent.com/viberesource/RuiC-PoseAtlas/main/%'
  OR remote_full_url LIKE 'https://raw.githubusercontent.com/viberesource/RuiC-PoseAtlas/main/%'
  OR angles_json LIKE '%https://raw.githubusercontent.com/viberesource/RuiC-PoseAtlas/main/%';

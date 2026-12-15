import type { AtlasAngleVariant, AtlasAssetRecord } from "@/lib/db/types";

export const POSE_ATLAS_CDN_BASE = "https://hruiccc.github.io/RuiC-PoseAtlas";
export const PORTRAIT_ATLAS_CDN_BASE = "https://ai-portrait-gallery.pages.dev";
const LEGACY_RAW_GITHUB_PREFIX =
  "https://raw.githubusercontent.com/viberesource/RuiC-PoseAtlas/main/";

/**
 * Rewrites legacy raw.githubusercontent.com PoseAtlas URLs to the canonical
 * GitHub Pages CDN (https://hruiccc.github.io/RuiC-PoseAtlas/...).
 */
export function normalizeAtlasRemoteUrl(
  url: string | null | undefined
): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith(LEGACY_RAW_GITHUB_PREFIX)) {
    return `${POSE_ATLAS_CDN_BASE}/${trimmed.slice(LEGACY_RAW_GITHUB_PREFIX.length)}`;
  }
  return trimmed;
}

/**
 * Normalizes pose angle names (e.g. "diag" -> "diagonal") so both filename
 * shorthand ("diag") and metadata angle key ("diagonal") match reliably.
 */
export function normalizePoseAngleKey(angle?: string | null): string | undefined {
  if (!angle) return undefined;
  const clean = angle.trim().toLowerCase();
  if (!clean) return undefined;
  if (clean === "diag") return "diagonal";
  return clean;
}

/**
 * Parses an Atlas reference string such as:
 *   - "atlas:pose:full_sexy_P001@diagonal"
 *   - "atlas:pose:full_sexy_P001@diag"
 *   - "atlas:face:f009cba9893"
 *   - "atlas:outfit:SPR-0001"
 *   - "pose:full_sexy_P001"
 */
export function parseAtlasReference(ref: string): {
  atlasId: string;
  angle?: string;
} {
  const withoutPrefix = ref.trim().startsWith("atlas:")
    ? ref.trim().slice("atlas:".length)
    : ref.trim();
  const atIdx = withoutPrefix.indexOf("@");
  if (atIdx === -1) {
    return { atlasId: withoutPrefix };
  }
  const atlasId = withoutPrefix.slice(0, atIdx).trim();
  const angle = normalizePoseAngleKey(withoutPrefix.slice(atIdx + 1));
  return { atlasId, ...(angle ? { angle } : {}) };
}

/**
 * Formats an Atlas reference ID, preserving the exact chosen angle for poses.
 */
export function formatAtlasReference(atlasId: string, angle?: string | null): string {
  const cleanId = atlasId.trim().startsWith("atlas:")
    ? atlasId.trim().slice("atlas:".length)
    : atlasId.trim();
  const normalizedAngle = normalizePoseAngleKey(angle);
  if (cleanId.startsWith("pose:") && normalizedAngle) {
    return `atlas:${cleanId}@${normalizedAngle}`;
  }
  return `atlas:${cleanId}`;
}

export function matchPoseAngleVariant(
  angles: AtlasAngleVariant[],
  requestedAngle?: string | null
): AtlasAngleVariant | undefined {
  if (!angles || angles.length === 0) return undefined;
  const target = normalizePoseAngleKey(requestedAngle);
  if (!target) {
    return angles.find((a) => normalizePoseAngleKey(a.angle) === "front") ?? angles[0];
  }
  return (
    angles.find((a) => normalizePoseAngleKey(a.angle) === target) ??
    (target === "diagonal"
      ? angles.find((a) => a.full.includes("_diag.") || a.thumb.includes("_diag."))
      : undefined)
  );
}

/**
 * Resolves the STRICT HIGH-RESOLUTION input source for AI generation.
 * Never falls back to storageThumbKey or remoteThumbUrl so thumbnails are
 * strictly reserved for UI gallery browsing while AI models always receive
 * the full-resolution source asset.
 */
export function resolveAtlasHighResInput(
  atlas: AtlasAssetRecord,
  requestedAngle?: string | null
): {
  storageFullKey: string | null;
  remoteFullUrl: string | null;
  resolvedAngle?: string;
} {
  const normalizedAngle = normalizePoseAngleKey(requestedAngle);

  if (atlas.atlasKind === "pose" && atlas.angles.length > 0) {
    const matched = matchPoseAngleVariant(atlas.angles, normalizedAngle);
    const effectiveAngle = matched
      ? normalizePoseAngleKey(matched.angle)
      : normalizedAngle ?? "front";

    // Use private storageFullKey only when it represents the primary/front full-res asset
    const canUsePrimaryStorageFull =
      Boolean(atlas.storageFullKey) &&
      (!effectiveAngle || effectiveAngle === "front");

    return {
      storageFullKey: canUsePrimaryStorageFull ? atlas.storageFullKey : null,
      remoteFullUrl: normalizeAtlasRemoteUrl(matched?.full ?? atlas.remoteFullUrl),
      resolvedAngle: effectiveAngle,
    };
  }

  return {
    storageFullKey: atlas.storageFullKey ?? null,
    remoteFullUrl: normalizeAtlasRemoteUrl(atlas.remoteFullUrl),
  };
}

/**
 * Resolves the lightweight thumbnail source strictly for UI gallery browsing.
 */
export function resolveAtlasThumbPreview(
  atlas: AtlasAssetRecord,
  requestedAngle?: string | null
): {
  storageThumbKey: string | null;
  remoteThumbUrl: string | null;
  resolvedAngle?: string;
} {
  const normalizedAngle = normalizePoseAngleKey(requestedAngle);

  if (atlas.atlasKind === "pose" && atlas.angles.length > 0) {
    const matched = matchPoseAngleVariant(atlas.angles, normalizedAngle);
    const effectiveAngle = matched
      ? normalizePoseAngleKey(matched.angle)
      : normalizedAngle ?? "front";
    const canUsePrimaryStorageThumb =
      Boolean(atlas.storageThumbKey) &&
      (!effectiveAngle || effectiveAngle === "front");

    return {
      storageThumbKey: canUsePrimaryStorageThumb ? atlas.storageThumbKey : null,
      remoteThumbUrl: normalizeAtlasRemoteUrl(matched?.thumb ?? atlas.remoteThumbUrl),
      resolvedAngle: effectiveAngle,
    };
  }

  return {
    storageThumbKey: atlas.storageThumbKey ?? null,
    remoteThumbUrl: normalizeAtlasRemoteUrl(atlas.remoteThumbUrl),
  };
}

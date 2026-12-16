import type { DatabaseProvider } from "@/lib/db/types";

/**
 * Verifies that every user-uploaded asset reference (`asset:<uuid>` or raw `<uuid>`)
 * belongs to `userId`. Public catalog references (`atlas:*`) are allowed.
 * Returns an actionable error message when unauthorized, or `null` when valid.
 */
export async function verifyUserOwnedReferences(
  db: DatabaseProvider,
  userId: string,
  refs: Array<string | null | undefined>
): Promise<string | null> {
  const checked = new Set<string>();
  for (const raw of refs) {
    const val = (raw ?? "").trim();
    if (!val || val.startsWith("atlas:")) continue;
    const assetId = val.startsWith("asset:")
      ? val.slice("asset:".length).trim()
      : val;
    if (!assetId || checked.has(assetId)) continue;
    checked.add(assetId);
    const owned = await db.getUserAssetById(assetId, userId);
    if (!owned) {
      return `Referenced user asset not found or unauthorized: ${assetId}`;
    }
  }
  return null;
}

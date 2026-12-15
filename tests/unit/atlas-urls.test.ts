import { describe, expect, it } from "vitest";
import type { AtlasAssetRecord } from "@/lib/db/types";
import {
  formatAtlasReference,
  parseAtlasReference,
  resolveAtlasHighResInput,
  resolveAtlasThumbPreview,
} from "@/lib/media/atlas-urls";

function makeBaseAtlas(overrides: Partial<AtlasAssetRecord>): AtlasAssetRecord {
  return {
    id: "pose:full_sexy_P001",
    atlasKind: "pose",
    externalCode: "full_sexy_P001",
    title: "Pose P001",
    subtitle: "",
    category: "sexy",
    subCategory: "",
    genderPresentation: "unspecified",
    hairKey: "",
    hairStyle: "",
    colorKey: "",
    materialKey: "",
    seasonKey: "",
    styleTags: [],
    poseAction: "posing",
    angles: [],
    names: {},
    width: null,
    height: null,
    expectedBytes: null,
    remoteThumbUrl: null,
    remoteFullUrl: null,
    storageThumbKey: null,
    storageFullKey: null,
    mirrorStatus: "remote_only",
    sourceName: "RuiC-PoseAtlas",
    license: "Creative reference",
    sourceUrl: "https://hruiccc.github.io/RuiC-PoseAtlas/",
    rawMetadata: {},
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe("Atlas Thumbnail UI vs High-Res AI Input Resolver", () => {
  it("resolves exact high-res Pose PNG by selected angle (front vs diag) while keeping JPG thumb for UI", () => {
    const pose = makeBaseAtlas({
      id: "pose:full_sexy_P001",
      atlasKind: "pose",
      externalCode: "full_sexy_P001",
      remoteThumbUrl: "https://hruiccc.github.io/RuiC-PoseAtlas/thumbs/full_sexy_P001_front.jpg",
      remoteFullUrl: "https://hruiccc.github.io/RuiC-PoseAtlas/img/full_sexy_P001_front.png",
      angles: [
        {
          angle: "front",
          thumb: "https://hruiccc.github.io/RuiC-PoseAtlas/thumbs/full_sexy_P001_front.jpg",
          full: "https://hruiccc.github.io/RuiC-PoseAtlas/img/full_sexy_P001_front.png",
        },
        {
          angle: "diagonal",
          thumb: "https://hruiccc.github.io/RuiC-PoseAtlas/thumbs/full_sexy_P001_diag.jpg",
          full: "https://hruiccc.github.io/RuiC-PoseAtlas/img/full_sexy_P001_diag.png",
        },
      ],
    });

    // Front angle
    const frontRef = formatAtlasReference(pose.id, "front");
    expect(frontRef).toBe("atlas:pose:full_sexy_P001@front");
    const parsedFront = parseAtlasReference(frontRef);
    expect(resolveAtlasThumbPreview(pose, parsedFront.angle).remoteThumbUrl).toBe(
      "https://hruiccc.github.io/RuiC-PoseAtlas/thumbs/full_sexy_P001_front.jpg"
    );
    expect(resolveAtlasHighResInput(pose, parsedFront.angle).remoteFullUrl).toBe(
      "https://hruiccc.github.io/RuiC-PoseAtlas/img/full_sexy_P001_front.png"
    );

    // Diagonal / diag angle
    const diagRef = formatAtlasReference(pose.id, "diag");
    expect(diagRef).toBe("atlas:pose:full_sexy_P001@diagonal");
    const parsedDiag = parseAtlasReference(diagRef);
    expect(resolveAtlasThumbPreview(pose, parsedDiag.angle).remoteThumbUrl).toBe(
      "https://hruiccc.github.io/RuiC-PoseAtlas/thumbs/full_sexy_P001_diag.jpg"
    );
    expect(resolveAtlasHighResInput(pose, parsedDiag.angle).remoteFullUrl).toBe(
      "https://hruiccc.github.io/RuiC-PoseAtlas/img/full_sexy_P001_diag.png"
    );
  });

  it("resolves Portrait Face full PNG even when storageThumbKey is mirrored (--thumbs-only)", () => {
    const face = makeBaseAtlas({
      id: "face:f009cba9893",
      atlasKind: "face",
      externalCode: "f009cba9893",
      remoteThumbUrl: "https://ai-portrait-gallery.pages.dev/img/thumb/f009cba9893.webp",
      remoteFullUrl: "https://ai-portrait-gallery.pages.dev/img/full/f009cba9893.png",
      storageThumbKey: "atlas/face/thumbs/f009cba9893.webp",
      storageFullKey: null,
    });

    // UI uses mirrored thumbnail
    const uiThumb = resolveAtlasThumbPreview(face);
    expect(uiThumb.storageThumbKey).toBe("atlas/face/thumbs/f009cba9893.webp");

    // AI generation input MUST ignore storageThumbKey and fetch the full-res PNG!
    const aiInput = resolveAtlasHighResInput(face);
    expect(aiInput.storageFullKey).toBeNull();
    expect(aiInput.remoteFullUrl).toBe(
      "https://ai-portrait-gallery.pages.dev/img/full/f009cba9893.png"
    );
  });

  it("resolves Costume Outfit full WebP and normalizes legacy raw.githubusercontent URLs", () => {
    const outfit = makeBaseAtlas({
      id: "outfit:SPR-0001",
      atlasKind: "outfit",
      externalCode: "SPR-0001",
      remoteThumbUrl:
        "https://raw.githubusercontent.com/viberesource/RuiC-PoseAtlas/main/costume/thumbs/SPR-0001.webp",
      remoteFullUrl:
        "https://raw.githubusercontent.com/viberesource/RuiC-PoseAtlas/main/costume/img/SPR-0001.webp",
    });

    expect(resolveAtlasThumbPreview(outfit).remoteThumbUrl).toBe(
      "https://hruiccc.github.io/RuiC-PoseAtlas/costume/thumbs/SPR-0001.webp"
    );
    expect(resolveAtlasHighResInput(outfit).remoteFullUrl).toBe(
      "https://hruiccc.github.io/RuiC-PoseAtlas/costume/img/SPR-0001.webp"
    );
  });
});

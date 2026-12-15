export interface ParsedMediaMetadata {
  mimeType: "image/png" | "image/jpeg" | "image/webp" | "video/mp4" | "video/webm";
  kind: "image" | "video";
  width?: number;
  height?: number;
  aspectRatioLabel?: string;
}

function readU16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readU32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) >>> 0) |
    (bytes[offset + 1] << 16) |
    (bytes[offset + 2] << 8) |
    bytes[offset + 3]
  );
}

function readU16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readU24LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

export function formatClosestAspectRatio(width?: number, height?: number): string | undefined {
  if (!width || !height || width <= 0 || height <= 0) return undefined;
  const known: Array<{ label: string; ratio: number }> = [
    { label: "1:1", ratio: 1 },
    { label: "9:16", ratio: 9 / 16 },
    { label: "16:9", ratio: 16 / 9 },
    { label: "4:3", ratio: 4 / 3 },
    { label: "3:4", ratio: 3 / 4 },
    { label: "3:2", ratio: 3 / 2 },
    { label: "2:3", ratio: 2 / 3 },
    { label: "21:9", ratio: 21 / 9 },
    { label: "4:5", ratio: 4 / 5 },
    { label: "5:4", ratio: 5 / 4 },
  ];
  const actual = width / height;
  let best = known[0];
  let bestDiff = Math.abs(actual - best.ratio);
  for (const item of known) {
    const diff = Math.abs(actual - item.ratio);
    if (diff < bestDiff) {
      best = item;
      bestDiff = diff;
    }
  }
  if (bestDiff / best.ratio < 0.04) {
    return best.label;
  }
  const d = gcd(width, height);
  return `${Math.round(width / d)}:${Math.round(height / d)}`;
}

export function parseImageMetadata(bytes: Uint8Array): ParsedMediaMetadata {
  if (bytes.length < 12) {
    throw new Error("Invalid media file: payload too small");
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    let width: number | undefined;
    let height: number | undefined;
    if (
      bytes.length >= 24 &&
      bytes[12] === 0x49 &&
      bytes[13] === 0x48 &&
      bytes[14] === 0x44 &&
      bytes[15] === 0x52
    ) {
      width = readU32BE(bytes, 16);
      height = readU32BE(bytes, 20);
    }
    return {
      mimeType: "image/png",
      kind: "image",
      width,
      height,
      aspectRatioLabel: formatClosestAspectRatio(width, height),
    };
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    let offset = 2;
    let width: number | undefined;
    let height: number | undefined;
    while (offset + 4 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = bytes[offset + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      if (marker === 0xd9 || marker === 0xda) break;
      const segmentLen = readU16BE(bytes, offset + 2);
      if (segmentLen < 2) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && offset + 9 <= bytes.length) {
        height = readU16BE(bytes, offset + 5);
        width = readU16BE(bytes, offset + 7);
        break;
      }
      offset += 2 + segmentLen;
    }
    return {
      mimeType: "image/jpeg",
      kind: "image",
      width,
      height,
      aspectRatioLabel: formatClosestAspectRatio(width, height),
    };
  }

  // WebP: RIFF .... WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    let width: number | undefined;
    let height: number | undefined;
    if (bytes.length >= 30) {
      const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
      if (chunk === "VP8 " && bytes.length >= 30) {
        width = readU16LE(bytes, 26) & 0x3fff;
        height = readU16LE(bytes, 28) & 0x3fff;
      } else if (chunk === "VP8L" && bytes.length >= 25) {
        const b0 = bytes[21];
        const b1 = bytes[22];
        const b2 = bytes[23];
        const b3 = bytes[24];
        width = 1 + (((b1 & 0x3f) << 8) | b0);
        height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
      } else if (chunk === "VP8X" && bytes.length >= 30) {
        width = 1 + readU24LE(bytes, 24);
        height = 1 + readU24LE(bytes, 27);
      }
    }
    return {
      mimeType: "image/webp",
      kind: "image",
      width,
      height,
      aspectRatioLabel: formatClosestAspectRatio(width, height),
    };
  }

  throw new Error("Unsupported image binary format: expected PNG, JPEG, or WebP");
}

export function parseVideoMagicBytes(bytes: Uint8Array): ParsedMediaMetadata {
  if (bytes.length < 12) {
    throw new Error("Invalid video file: payload too small");
  }
  // MP4 / ISO BMFF: offset 4..7 == "ftyp"
  if (
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    return { mimeType: "video/mp4", kind: "video" };
  }
  // WebM / EBML: 1A 45 DF A3
  if (
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  ) {
    return { mimeType: "video/webm", kind: "video" };
  }
  throw new Error("Unsupported video binary format: expected MP4 or WebM");
}

/**
 * Pure-TypeScript ISO/IEC 14496-12 (ISOBMFF / MP4) inspector, +faststart optimizer,
 * and lossless multi-segment H.264/AAC MP4 concatenator.
 *
 * Uses only standard Web TypedArrays (zero Node-only APIs or native binaries),
 * running identically on Netlify Functions, Vercel, and Cloudflare Workers.
 */

export interface Mp4BoxRef {
  type: string;
  start: number;
  end: number;
  size: number;
  headerSize: number;
  payloadStart: number;
}

export interface Mp4SamplePlan {
  offset: number;
  size: number;
  dtsDelta: number;
  ctsOffset: number;
  isSync: boolean;
}

export interface Mp4VideoTrackInfo {
  codec: string;
  width: number;
  height: number;
  timescale: number;
  durationTicks: number;
  durationSeconds: number;
  nalLengthSize: number;
  spsList: Uint8Array[];
  ppsList: Uint8Array[];
  sampleEntryBox: Uint8Array;
  samples: Mp4SamplePlan[];
  hasCompositionOffsets: boolean;
}

export interface Mp4AudioTrackInfo {
  codec: string;
  channelCount: number;
  sampleRate: number;
  timescale: number;
  durationTicks: number;
  durationSeconds: number;
  sampleEntryBox: Uint8Array;
  samples: Mp4SamplePlan[];
}

export interface Mp4Inspection {
  durationSeconds: number;
  width: number | null;
  height: number | null;
  isFaststart: boolean;
  isFragmented: boolean;
  videoTrack: Mp4VideoTrackInfo | null;
  audioTrack: Mp4AudioTrackInfo | null;
}

function readAscii4(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3]
  );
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
  ) >>> 0;
}

function readI32BE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] << 24) |
    (bytes[offset + 1] << 16) |
    (bytes[offset + 2] << 8) |
    bytes[offset + 3]
  );
}

function readU64BE(bytes: Uint8Array, offset: number): number {
  const hi = readU32BE(bytes, offset);
  const lo = readU32BE(bytes, offset + 4);
  return hi * 4294967296 + lo;
}

function writeU16BE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = (val >>> 8) & 0xff;
  buf[offset + 1] = val & 0xff;
}

function writeU32BE(buf: Uint8Array, offset: number, val: number): void {
  const v = val >>> 0;
  buf[offset] = (v >>> 24) & 0xff;
  buf[offset + 1] = (v >>> 16) & 0xff;
  buf[offset + 2] = (v >>> 8) & 0xff;
  buf[offset + 3] = v & 0xff;
}

function writeI32BE(buf: Uint8Array, offset: number, val: number): void {
  writeU32BE(buf, offset, val >>> 0);
}

function writeU64BE(buf: Uint8Array, offset: number, val: number): void {
  const hi = Math.floor(val / 4294967296) >>> 0;
  const lo = (val - hi * 4294967296) >>> 0;
  writeU32BE(buf, offset, hi);
  writeU32BE(buf, offset + 4, lo);
}

function writeAscii4(buf: Uint8Array, offset: number, fourcc: string): void {
  for (let i = 0; i < 4; i += 1) {
    buf[offset + i] = fourcc.charCodeAt(i) & 0xff;
  }
}

export function listChildBoxes(
  bytes: Uint8Array,
  start: number,
  end: number
): Mp4BoxRef[] {
  const boxes: Mp4BoxRef[] = [];
  let pos = start;
  while (pos + 8 <= end) {
    const size32 = readU32BE(bytes, pos);
    const type = readAscii4(bytes, pos + 4);
    let size = size32;
    let headerSize = 8;

    if (size32 === 1) {
      if (pos + 16 > end) break;
      size = readU64BE(bytes, pos + 8);
      headerSize = 16;
    } else if (size32 === 0) {
      size = end - pos;
    }

    if (size < headerSize || pos + size > end) {
      break;
    }

    boxes.push({
      type,
      start: pos,
      end: pos + size,
      size,
      headerSize,
      payloadStart: pos + headerSize,
    });
    pos += size;
  }
  return boxes;
}

function findBox(
  bytes: Uint8Array,
  start: number,
  end: number,
  type: string
): Mp4BoxRef | null {
  return listChildBoxes(bytes, start, end).find((b) => b.type === type) ?? null;
}

function parseAvcC(
  bytes: Uint8Array,
  box: Mp4BoxRef
): { nalLengthSize: number; spsList: Uint8Array[]; ppsList: Uint8Array[] } | null {
  const p = box.payloadStart;
  if (p + 7 > box.end) return null;
  const nalLengthSize = (bytes[p + 4] & 0x03) + 1;
  const numSps = bytes[p + 5] & 0x1f;
  let cursor = p + 6;
  const spsList: Uint8Array[] = [];
  for (let i = 0; i < numSps; i += 1) {
    if (cursor + 2 > box.end) return null;
    const len = readU16BE(bytes, cursor);
    cursor += 2;
    if (cursor + len > box.end) return null;
    spsList.push(bytes.slice(cursor, cursor + len));
    cursor += len;
  }
  if (cursor + 1 > box.end) return null;
  const numPps = bytes[cursor];
  cursor += 1;
  const ppsList: Uint8Array[] = [];
  for (let i = 0; i < numPps; i += 1) {
    if (cursor + 2 > box.end) return null;
    const len = readU16BE(bytes, cursor);
    cursor += 2;
    if (cursor + len > box.end) return null;
    ppsList.push(bytes.slice(cursor, cursor + len));
    cursor += len;
  }
  return { nalLengthSize, spsList, ppsList };
}

function parseStblSamples(
  bytes: Uint8Array,
  stbl: Mp4BoxRef,
  defaultAllSync: boolean
): { samples: Mp4SamplePlan[]; hasCompositionOffsets: boolean } | null {
  const stts = findBox(bytes, stbl.payloadStart, stbl.end, "stts");
  const stsc = findBox(bytes, stbl.payloadStart, stbl.end, "stsc");
  const stsz = findBox(bytes, stbl.payloadStart, stbl.end, "stsz");
  const stco = findBox(bytes, stbl.payloadStart, stbl.end, "stco");
  const co64 = findBox(bytes, stbl.payloadStart, stbl.end, "co64");
  const ctts = findBox(bytes, stbl.payloadStart, stbl.end, "ctts");
  const stss = findBox(bytes, stbl.payloadStart, stbl.end, "stss");

  if (!stts || !stsc || !stsz || (!stco && !co64)) {
    return null;
  }

  // 1. Sample sizes (stsz)
  if (stsz.payloadStart + 12 > stsz.end) return null;
  const fixedSampleSize = readU32BE(bytes, stsz.payloadStart + 4);
  const sampleCount = readU32BE(bytes, stsz.payloadStart + 8);
  if (sampleCount === 0) {
    return { samples: [], hasCompositionOffsets: false };
  }
  const sampleSizes = new Uint32Array(sampleCount);
  if (fixedSampleSize > 0) {
    sampleSizes.fill(fixedSampleSize);
  } else {
    if (stsz.payloadStart + 12 + sampleCount * 4 > stsz.end) return null;
    for (let i = 0; i < sampleCount; i += 1) {
      sampleSizes[i] = readU32BE(bytes, stsz.payloadStart + 12 + i * 4);
    }
  }

  // 2. Chunk offsets (stco or co64)
  const chunkOffsets: number[] = [];
  if (stco) {
    if (stco.payloadStart + 8 > stco.end) return null;
    const count = readU32BE(bytes, stco.payloadStart + 4);
    if (stco.payloadStart + 8 + count * 4 > stco.end) return null;
    for (let i = 0; i < count; i += 1) {
      chunkOffsets.push(readU32BE(bytes, stco.payloadStart + 8 + i * 4));
    }
  } else if (co64) {
    if (co64.payloadStart + 8 > co64.end) return null;
    const count = readU32BE(bytes, co64.payloadStart + 4);
    if (co64.payloadStart + 8 + count * 8 > co64.end) return null;
    for (let i = 0; i < count; i += 1) {
      chunkOffsets.push(readU64BE(bytes, co64.payloadStart + 8 + i * 8));
    }
  }

  // 3. Sample-to-chunk mapping (stsc)
  if (stsc.payloadStart + 8 > stsc.end) return null;
  const stscCount = readU32BE(bytes, stsc.payloadStart + 4);
  if (stscCount === 0 || stsc.payloadStart + 8 + stscCount * 12 > stsc.end) {
    return null;
  }
  const stscEntries: Array<{ firstChunk: number; samplesPerChunk: number }> = [];
  for (let i = 0; i < stscCount; i += 1) {
    const base = stsc.payloadStart + 8 + i * 12;
    stscEntries.push({
      firstChunk: readU32BE(bytes, base),
      samplesPerChunk: readU32BE(bytes, base + 4),
    });
  }

  // 4. Decode deltas (stts)
  if (stts.payloadStart + 8 > stts.end) return null;
  const sttsCount = readU32BE(bytes, stts.payloadStart + 4);
  if (stts.payloadStart + 8 + sttsCount * 8 > stts.end) return null;
  const dtsDeltas = new Uint32Array(sampleCount);
  let dtsCursor = 0;
  for (let i = 0; i < sttsCount && dtsCursor < sampleCount; i += 1) {
    const base = stts.payloadStart + 8 + i * 8;
    const cnt = readU32BE(bytes, base);
    const delta = readU32BE(bytes, base + 4);
    const limit = Math.min(sampleCount, dtsCursor + cnt);
    while (dtsCursor < limit) {
      dtsDeltas[dtsCursor] = delta;
      dtsCursor += 1;
    }
  }

  // 5. Composition offsets (ctts)
  const ctsOffsets = new Int32Array(sampleCount);
  let hasCompositionOffsets = false;
  if (ctts && ctts.payloadStart + 8 <= ctts.end) {
    const cttsVersion = bytes[ctts.payloadStart];
    const cttsCount = readU32BE(bytes, ctts.payloadStart + 4);
    if (ctts.payloadStart + 8 + cttsCount * 8 <= ctts.end) {
      let ctsCursor = 0;
      for (let i = 0; i < cttsCount && ctsCursor < sampleCount; i += 1) {
        const base = ctts.payloadStart + 8 + i * 8;
        const cnt = readU32BE(bytes, base);
        const offsetVal =
          cttsVersion === 1
            ? readI32BE(bytes, base + 4)
            : readI32BE(bytes, base + 4);
        if (offsetVal !== 0) hasCompositionOffsets = true;
        const limit = Math.min(sampleCount, ctsCursor + cnt);
        while (ctsCursor < limit) {
          ctsOffsets[ctsCursor] = offsetVal;
          ctsCursor += 1;
        }
      }
    }
  }

  // 6. Sync samples (stss)
  const syncSet = new Set<number>();
  if (stss && stss.payloadStart + 8 <= stss.end) {
    const syncCount = readU32BE(bytes, stss.payloadStart + 4);
    if (stss.payloadStart + 8 + syncCount * 4 <= stss.end) {
      for (let i = 0; i < syncCount; i += 1) {
        syncSet.add(readU32BE(bytes, stss.payloadStart + 8 + i * 4));
      }
    }
  }

  // 7. Materialize exact sample byte offsets
  const samples: Mp4SamplePlan[] = [];
  let sampleIdx = 0;
  for (let e = 0; e < stscEntries.length && sampleIdx < sampleCount; e += 1) {
    const startChunk = Math.max(1, stscEntries[e].firstChunk);
    const endChunk =
      e + 1 < stscEntries.length
        ? Math.min(chunkOffsets.length, stscEntries[e + 1].firstChunk - 1)
        : chunkOffsets.length;
    const perChunk = stscEntries[e].samplesPerChunk;

    for (let c = startChunk; c <= endChunk && sampleIdx < sampleCount; c += 1) {
      let byteOffset = chunkOffsets[c - 1];
      for (let k = 0; k < perChunk && sampleIdx < sampleCount; k += 1) {
        const sz = sampleSizes[sampleIdx];
        if (byteOffset < 0 || byteOffset + sz > bytes.byteLength) {
          return null;
        }
        const isSync = stss
          ? syncSet.has(sampleIdx + 1)
          : defaultAllSync || sampleIdx === 0;
        samples.push({
          offset: byteOffset,
          size: sz,
          dtsDelta: dtsDeltas[sampleIdx] || 1,
          ctsOffset: ctsOffsets[sampleIdx] || 0,
          isSync,
        });
        byteOffset += sz;
        sampleIdx += 1;
      }
    }
  }

  if (samples.length !== sampleCount) {
    return null;
  }

  return { samples, hasCompositionOffsets };
}

/**
 * Inspects an MP4 buffer to extract its exact container/track duration, dimensions,
 * faststart status, and H.264/AAC sample plans.
 */
export function inspectMp4Buffer(bytes: Uint8Array): Mp4Inspection | null {
  if (bytes.byteLength < 16) return null;
  const topBoxes = listChildBoxes(bytes, 0, bytes.byteLength);
  const ftypIdx = topBoxes.findIndex((b) => b.type === "ftyp");
  const moovIdx = topBoxes.findIndex((b) => b.type === "moov");
  const mdatIdx = topBoxes.findIndex((b) => b.type === "mdat");
  if (ftypIdx === -1 || moovIdx === -1) return null;

  const isFragmented = topBoxes.some((b) => b.type === "moof");
  const isFaststart = mdatIdx === -1 || moovIdx < mdatIdx;
  const moov = topBoxes[moovIdx];

  const mvhd = findBox(bytes, moov.payloadStart, moov.end, "mvhd");
  let movieDurationSeconds = 0;
  if (mvhd) {
    const v = bytes[mvhd.payloadStart];
    if (v === 0 && mvhd.payloadStart + 20 <= mvhd.end) {
      const ts = readU32BE(bytes, mvhd.payloadStart + 12);
      const dur = readU32BE(bytes, mvhd.payloadStart + 16);
      if (ts > 0) movieDurationSeconds = dur / ts;
    } else if (v === 1 && mvhd.payloadStart + 32 <= mvhd.end) {
      const ts = readU32BE(bytes, mvhd.payloadStart + 20);
      const dur = readU64BE(bytes, mvhd.payloadStart + 24);
      if (ts > 0) movieDurationSeconds = dur / ts;
    }
  }

  let videoTrack: Mp4VideoTrackInfo | null = null;
  let audioTrack: Mp4AudioTrackInfo | null = null;

  const traks = listChildBoxes(bytes, moov.payloadStart, moov.end).filter(
    (b) => b.type === "trak"
  );

  for (const trak of traks) {
    const tkhd = findBox(bytes, trak.payloadStart, trak.end, "tkhd");
    const mdia = findBox(bytes, trak.payloadStart, trak.end, "mdia");
    if (!mdia) continue;

    const mdhd = findBox(bytes, mdia.payloadStart, mdia.end, "mdhd");
    const hdlr = findBox(bytes, mdia.payloadStart, mdia.end, "hdlr");
    const minf = findBox(bytes, mdia.payloadStart, mdia.end, "minf");
    if (!mdhd || !hdlr || !minf || hdlr.payloadStart + 12 > hdlr.end) continue;

    const handlerType = readAscii4(bytes, hdlr.payloadStart + 8);
    const mdhdVersion = bytes[mdhd.payloadStart];
    let trackTimescale = 0;
    let trackDurationTicks = 0;
    if (mdhdVersion === 0 && mdhd.payloadStart + 20 <= mdhd.end) {
      trackTimescale = readU32BE(bytes, mdhd.payloadStart + 12);
      trackDurationTicks = readU32BE(bytes, mdhd.payloadStart + 16);
    } else if (mdhdVersion === 1 && mdhd.payloadStart + 32 <= mdhd.end) {
      trackTimescale = readU32BE(bytes, mdhd.payloadStart + 20);
      trackDurationTicks = readU64BE(bytes, mdhd.payloadStart + 24);
    }

    const stbl = findBox(bytes, minf.payloadStart, minf.end, "stbl");
    if (!stbl) continue;
    const stsd = findBox(bytes, stbl.payloadStart, stbl.end, "stsd");
    if (!stsd || stsd.payloadStart + 16 > stsd.end) continue;

    const entryBoxes = listChildBoxes(bytes, stsd.payloadStart + 8, stsd.end);
    if (entryBoxes.length === 0) continue;
    const firstEntry = entryBoxes[0];
    const sampleEntryBytes = bytes.slice(firstEntry.start, firstEntry.end);

    if (handlerType === "vide" && !videoTrack) {
      let width = 0;
      let height = 0;
      if (firstEntry.payloadStart + 28 <= firstEntry.end) {
        width = readU16BE(bytes, firstEntry.payloadStart + 24);
        height = readU16BE(bytes, firstEntry.payloadStart + 26);
      }
      if ((!width || !height) && tkhd) {
        const tv = bytes[tkhd.payloadStart];
        const wOff = tkhd.payloadStart + (tv === 1 ? 88 : 76);
        if (wOff + 8 <= tkhd.end) {
          width = readU32BE(bytes, wOff) >>> 16;
          height = readU32BE(bytes, wOff + 4) >>> 16;
        }
      }

      let nalLengthSize = 4;
      let spsList: Uint8Array[] = [];
      let ppsList: Uint8Array[] = [];
      if (firstEntry.payloadStart + 78 < firstEntry.end) {
        const avcC = findBox(
          bytes,
          firstEntry.payloadStart + 78,
          firstEntry.end,
          "avcC"
        );
        if (avcC) {
          const parsedAvc = parseAvcC(bytes, avcC);
          if (parsedAvc) {
            nalLengthSize = parsedAvc.nalLengthSize;
            spsList = parsedAvc.spsList;
            ppsList = parsedAvc.ppsList;
          }
        }
      }

      const parsedSamples = parseStblSamples(bytes, stbl, false);
      const samples = parsedSamples?.samples ?? [];
      const sumTicks = samples.reduce((acc, s) => acc + s.dtsDelta, 0);
      const effectiveTicks = sumTicks > 0 ? sumTicks : trackDurationTicks;
      const durSec = trackTimescale > 0 ? effectiveTicks / trackTimescale : 0;

      videoTrack = {
        codec: firstEntry.type,
        width,
        height,
        timescale: trackTimescale,
        durationTicks: effectiveTicks,
        durationSeconds: durSec,
        nalLengthSize,
        spsList,
        ppsList,
        sampleEntryBox: sampleEntryBytes,
        samples,
        hasCompositionOffsets: parsedSamples?.hasCompositionOffsets ?? false,
      };
    } else if (handlerType === "soun" && !audioTrack) {
      let channelCount = 2;
      let sampleRate = trackTimescale || 48000;
      if (firstEntry.payloadStart + 28 <= firstEntry.end) {
        channelCount = readU16BE(bytes, firstEntry.payloadStart + 16) || 2;
        const srFixed = readU32BE(bytes, firstEntry.payloadStart + 24) >>> 16;
        if (srFixed > 0) sampleRate = srFixed;
      }

      const parsedSamples = parseStblSamples(bytes, stbl, true);
      const samples = parsedSamples?.samples ?? [];
      const sumTicks = samples.reduce((acc, s) => acc + s.dtsDelta, 0);
      const effectiveTicks = sumTicks > 0 ? sumTicks : trackDurationTicks;
      const durSec = trackTimescale > 0 ? effectiveTicks / trackTimescale : 0;

      audioTrack = {
        codec: firstEntry.type,
        channelCount,
        sampleRate,
        timescale: trackTimescale,
        durationTicks: effectiveTicks,
        durationSeconds: durSec,
        sampleEntryBox: sampleEntryBytes,
        samples,
      };
    }
  }

  const bestDuration =
    videoTrack && videoTrack.durationSeconds > 0
      ? videoTrack.durationSeconds
      : movieDurationSeconds;

  return {
    durationSeconds: Number(bestDuration.toFixed(3)),
    width: videoTrack?.width || null,
    height: videoTrack?.height || null,
    isFaststart,
    isFragmented,
    videoTrack,
    audioTrack,
  };
}

export function parseMp4DurationSeconds(bytes: Uint8Array): number | null {
  const info = inspectMp4Buffer(bytes);
  if (!info || info.durationSeconds <= 0) return null;
  return info.durationSeconds;
}

/**
 * Relocates the `moov` atom immediately after `ftyp` (+faststart) so HTML5 `<video>`
 * players begin playback on the very first HTTP chunk without end-of-file range seeks.
 */
export function faststartMp4(bytes: Uint8Array): Uint8Array {
  const topBoxes = listChildBoxes(bytes, 0, bytes.byteLength);
  const ftypIdx = topBoxes.findIndex((b) => b.type === "ftyp");
  const moovIdx = topBoxes.findIndex((b) => b.type === "moov");
  const mdatIdx = topBoxes.findIndex((b) => b.type === "mdat");
  if (
    ftypIdx === -1 ||
    moovIdx === -1 ||
    mdatIdx === -1 ||
    moovIdx < mdatIdx ||
    topBoxes.some((b) => b.type === "moof")
  ) {
    return bytes;
  }

  const moovBox = topBoxes[moovIdx];
  const shift = moovBox.size;
  const patchedMoov = bytes.slice(moovBox.start, moovBox.end);

  // Patch every stco / co64 inside patchedMoov by +shift
  const traks = listChildBoxes(
    patchedMoov,
    moovBox.headerSize,
    patchedMoov.byteLength
  ).filter((b) => b.type === "trak");

  for (const trak of traks) {
    const mdia = findBox(patchedMoov, trak.payloadStart, trak.end, "mdia");
    if (!mdia) continue;
    const minf = findBox(patchedMoov, mdia.payloadStart, mdia.end, "minf");
    if (!minf) continue;
    const stbl = findBox(patchedMoov, minf.payloadStart, minf.end, "stbl");
    if (!stbl) continue;

    const stco = findBox(patchedMoov, stbl.payloadStart, stbl.end, "stco");
    if (stco) {
      const count = readU32BE(patchedMoov, stco.payloadStart + 4);
      for (let i = 0; i < count; i += 1) {
        const off = stco.payloadStart + 8 + i * 4;
        const oldVal = readU32BE(patchedMoov, off);
        if (oldVal + shift > 0xffffffff) {
          // 32-bit stco overflow safety guard
          return bytes;
        }
        writeU32BE(patchedMoov, off, oldVal + shift);
      }
    }

    const co64 = findBox(patchedMoov, stbl.payloadStart, stbl.end, "co64");
    if (co64) {
      const count = readU32BE(patchedMoov, co64.payloadStart + 4);
      for (let i = 0; i < count; i += 1) {
        const off = co64.payloadStart + 8 + i * 8;
        const oldVal = readU64BE(patchedMoov, off);
        writeU64BE(patchedMoov, off, oldVal + shift);
      }
    }
  }

  const out = new Uint8Array(bytes.byteLength);
  let cursor = 0;
  for (let i = 0; i <= ftypIdx; i += 1) {
    const b = topBoxes[i];
    out.set(bytes.subarray(b.start, b.end), cursor);
    cursor += b.size;
  }
  out.set(patchedMoov, cursor);
  cursor += patchedMoov.byteLength;

  for (let i = ftypIdx + 1; i < topBoxes.length; i += 1) {
    if (i === moovIdx) continue;
    const b = topBoxes[i];
    out.set(bytes.subarray(b.start, b.end), cursor);
    cursor += b.size;
  }

  return cursor === out.byteLength ? out : bytes;
}

// --- ISOBMFF Box Builders for Lossless Concatenation ---

function makeBox(type: string, payloads: Uint8Array[]): Uint8Array {
  let payloadLen = 0;
  for (const p of payloads) payloadLen += p.byteLength;
  const total = 8 + payloadLen;
  const out = new Uint8Array(total);
  writeU32BE(out, 0, total);
  writeAscii4(out, 4, type);
  let pos = 8;
  for (const p of payloads) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  return out;
}

function makeFullBox(
  type: string,
  version: number,
  flags: number,
  payloads: Uint8Array[]
): Uint8Array {
  const vf = new Uint8Array(4);
  vf[0] = version & 0xff;
  vf[1] = (flags >>> 16) & 0xff;
  vf[2] = (flags >>> 8) & 0xff;
  vf[3] = flags & 0xff;
  return makeBox(type, [vf, ...payloads]);
}

function buildFtypBox(): Uint8Array {
  const body = new Uint8Array(20);
  writeAscii4(body, 0, "isom");
  writeU32BE(body, 4, 0x200);
  writeAscii4(body, 8, "isom");
  writeAscii4(body, 12, "iso2");
  writeAscii4(body, 16, "mp41");
  return makeBox("ftyp", [body]);
}

function buildMvhdBox(timescale: number, durationTicks: number, nextTrackId: number): Uint8Array {
  const body = new Uint8Array(108);
  // version 1 supports 64-bit durations cleanly
  writeU64BE(body, 0, 0); // creation_time
  writeU64BE(body, 8, 0); // modification_time
  writeU32BE(body, 16, timescale);
  writeU64BE(body, 20, durationTicks);
  writeU32BE(body, 28, 0x00010000); // rate 1.0
  writeU16BE(body, 32, 0x0100); // volume 1.0
  // matrix (identity) at offset 44
  writeU32BE(body, 44, 0x00010000);
  writeU32BE(body, 60, 0x00010000);
  writeU32BE(body, 76, 0x40000000);
  writeU32BE(body, 104, nextTrackId);
  return makeFullBox("mvhd", 1, 0, [body]);
}

function buildTkhdBox(params: {
  trackId: number;
  durationInMovieTimescale: number;
  width: number;
  height: number;
  isAudio: boolean;
}): Uint8Array {
  const body = new Uint8Array(92);
  writeU64BE(body, 0, 0); // creation_time
  writeU64BE(body, 8, 0); // modification_time
  writeU32BE(body, 16, params.trackId);
  writeU64BE(body, 24, params.durationInMovieTimescale);
  writeU16BE(body, 44, params.isAudio ? 0x0100 : 0);
  // identity matrix at offset 48
  writeU32BE(body, 48, 0x00010000);
  writeU32BE(body, 64, 0x00010000);
  writeU32BE(body, 80, 0x40000000);
  writeU32BE(body, 84, params.isAudio ? 0 : (params.width << 16) >>> 0);
  writeU32BE(body, 88, params.isAudio ? 0 : (params.height << 16) >>> 0);
  return makeFullBox("tkhd", 1, 0x000003, [body]);
}

function buildMdhdBox(timescale: number, durationTicks: number): Uint8Array {
  const full = new Uint8Array(32);
  writeU64BE(full, 0, 0);
  writeU64BE(full, 8, 0);
  writeU32BE(full, 16, timescale);
  writeU64BE(full, 20, durationTicks);
  writeU16BE(full, 28, 0x55c4); // 'und' language
  writeU16BE(full, 30, 0);
  return makeFullBox("mdhd", 1, 0, [full]);
}

function buildHdlrBox(handlerType: "vide" | "soun", name: string): Uint8Array {
  const nameBytes = new TextEncoder().encode(`${name}\0`);
  const fixed = new Uint8Array(20);
  writeAscii4(fixed, 4, handlerType);
  return makeFullBox("hdlr", 0, 0, [fixed, nameBytes]);
}

function buildVmhdBox(): Uint8Array {
  return makeFullBox("vmhd", 0, 1, [new Uint8Array(8)]);
}

function buildSmhdBox(): Uint8Array {
  return makeFullBox("smhd", 0, 0, [new Uint8Array(4)]);
}

function buildDinfBox(): Uint8Array {
  const url = makeFullBox("url ", 0, 1, []);
  const entryCount = new Uint8Array(4);
  writeU32BE(entryCount, 0, 1);
  const dref = makeFullBox("dref", 0, 0, [entryCount, url]);
  return makeBox("dinf", [dref]);
}

function buildStsdBox(sampleEntries: Uint8Array[]): Uint8Array {
  const countBuf = new Uint8Array(4);
  writeU32BE(countBuf, 0, sampleEntries.length);
  return makeFullBox("stsd", 0, 0, [countBuf, ...sampleEntries]);
}

function buildSttsBox(deltas: number[]): Uint8Array {
  const runs: Array<{ count: number; delta: number }> = [];
  for (const d of deltas) {
    const safeDelta = Math.max(1, Math.round(d));
    const prev = runs[runs.length - 1];
    if (prev && prev.delta === safeDelta) {
      prev.count += 1;
    } else {
      runs.push({ count: 1, delta: safeDelta });
    }
  }
  const body = new Uint8Array(4 + runs.length * 8);
  writeU32BE(body, 0, runs.length);
  for (let i = 0; i < runs.length; i += 1) {
    writeU32BE(body, 4 + i * 8, runs[i].count);
    writeU32BE(body, 8 + i * 8, runs[i].delta);
  }
  return makeFullBox("stts", 0, 0, [body]);
}

function buildCttsBox(offsets: number[]): Uint8Array {
  const runs: Array<{ count: number; offset: number }> = [];
  let hasNegative = false;
  for (const off of offsets) {
    const rounded = Math.round(off);
    if (rounded < 0) hasNegative = true;
    const prev = runs[runs.length - 1];
    if (prev && prev.offset === rounded) {
      prev.count += 1;
    } else {
      runs.push({ count: 1, offset: rounded });
    }
  }
  const body = new Uint8Array(4 + runs.length * 8);
  writeU32BE(body, 0, runs.length);
  for (let i = 0; i < runs.length; i += 1) {
    writeU32BE(body, 4 + i * 8, runs[i].count);
    writeI32BE(body, 8 + i * 8, runs[i].offset);
  }
  return makeFullBox("ctts", hasNegative ? 1 : 0, 0, [body]);
}

function buildStssBox(syncSampleNumbers1Based: number[]): Uint8Array {
  const body = new Uint8Array(4 + syncSampleNumbers1Based.length * 4);
  writeU32BE(body, 0, syncSampleNumbers1Based.length);
  for (let i = 0; i < syncSampleNumbers1Based.length; i += 1) {
    writeU32BE(body, 4 + i * 4, syncSampleNumbers1Based[i]);
  }
  return makeFullBox("stss", 0, 0, [body]);
}

function buildStscBox(
  chunks: Array<{ samplesInChunk: number; sampleDescriptionIndex: number }>
): Uint8Array {
  const body = new Uint8Array(4 + chunks.length * 12);
  writeU32BE(body, 0, chunks.length);
  for (let i = 0; i < chunks.length; i += 1) {
    writeU32BE(body, 4 + i * 12, i + 1); // first_chunk (1-based)
    writeU32BE(body, 8 + i * 12, chunks[i].samplesInChunk);
    writeU32BE(body, 12 + i * 12, chunks[i].sampleDescriptionIndex);
  }
  return makeFullBox("stsc", 0, 0, [body]);
}

function buildStszBox(sizes: number[]): Uint8Array {
  const body = new Uint8Array(8 + sizes.length * 4);
  writeU32BE(body, 0, 0); // variable sample sizes
  writeU32BE(body, 4, sizes.length);
  for (let i = 0; i < sizes.length; i += 1) {
    writeU32BE(body, 8 + i * 4, sizes[i]);
  }
  return makeFullBox("stsz", 0, 0, [body]);
}

function buildCo64Box(offsets: number[]): Uint8Array {
  const body = new Uint8Array(4 + offsets.length * 8);
  writeU32BE(body, 0, offsets.length);
  for (let i = 0; i < offsets.length; i += 1) {
    writeU64BE(body, 4 + i * 8, offsets[i]);
  }
  return makeFullBox("co64", 0, 0, [body]);
}

function prependParameterSetsIfNeeded(
  sampleBytes: Uint8Array,
  spsList: Uint8Array[],
  ppsList: Uint8Array[]
): Uint8Array {
  if (sampleBytes.byteLength < 5 || (spsList.length === 0 && ppsList.length === 0)) {
    return sampleBytes;
  }
  const firstNalType = sampleBytes[4] & 0x1f;
  if (firstNalType === 7) {
    return sampleBytes;
  }
  let prefixBytes = 0;
  for (const sps of spsList) prefixBytes += 4 + sps.byteLength;
  for (const pps of ppsList) prefixBytes += 4 + pps.byteLength;

  const merged = new Uint8Array(prefixBytes + sampleBytes.byteLength);
  let pos = 0;
  for (const sps of spsList) {
    writeU32BE(merged, pos, sps.byteLength);
    merged.set(sps, pos + 4);
    pos += 4 + sps.byteLength;
  }
  for (const pps of ppsList) {
    writeU32BE(merged, pos, pps.byteLength);
    merged.set(pps, pos + 4);
    pos += 4 + pps.byteLength;
  }
  merged.set(sampleBytes, pos);
  return merged;
}

/**
 * Losslessly concatenates 2+ compatible H.264/AAC MP4 segments (same width & height)
 * into a single +faststart `.mp4` buffer without re-encoding or quality loss.
 * Returns `null` if segments have mismatched dimensions/codecs/audio tracks.
 */
export function concatCompatibleMp4Segments(
  segments: Uint8Array[]
): Uint8Array | null {
  if (segments.length === 0) return null;
  if (segments.length === 1) return faststartMp4(segments[0]);

  const parsed = segments.map((seg) => inspectMp4Buffer(seg));
  if (parsed.some((p) => !p || p.isFragmented || !p.videoTrack)) {
    return null;
  }
  const infos = parsed as Mp4Inspection[];
  const firstVid = infos[0].videoTrack!;

  if (
    firstVid.width <= 0 ||
    firstVid.height <= 0 ||
    firstVid.samples.length === 0 ||
    (firstVid.codec !== "avc1" && firstVid.codec !== "avc3") ||
    firstVid.nalLengthSize !== 4
  ) {
    return null;
  }

  for (const info of infos) {
    const vt = info.videoTrack!;
    if (
      vt.codec !== firstVid.codec ||
      vt.width !== firstVid.width ||
      vt.height !== firstVid.height ||
      vt.nalLengthSize !== 4 ||
      vt.samples.length === 0 ||
      vt.timescale <= 0
    ) {
      return null;
    }
  }

  // Audio compatibility check: either all segments lack audio, or all segments share matching mp4a config
  const hasAnyAudio = infos.some(
    (i) => Boolean(i.audioTrack && i.audioTrack.samples.length > 0)
  );
  const allHaveAudio = infos.every(
    (i) => Boolean(i.audioTrack && i.audioTrack.samples.length > 0)
  );
  if (hasAnyAudio && !allHaveAudio) {
    return null;
  }

  if (allHaveAudio) {
    const firstAud = infos[0].audioTrack!;
    for (const info of infos) {
      const at = info.audioTrack!;
      if (
        at.codec !== "mp4a" ||
        at.channelCount !== firstAud.channelCount ||
        at.sampleRate !== firstAud.sampleRate ||
        at.timescale !== firstAud.timescale ||
        at.samples.length === 0
      ) {
        return null;
      }
    }
  }

  const MOVIE_TIMESCALE = 90000;
  const VIDEO_TIMESCALE = 90000;

  // Assemble video chunks (1 chunk per segment, referencing that segment's own stsd entry + in-band SPS/PPS)
  const videoSampleEntries: Uint8Array[] = [];
  const videoChunkBuffers: Uint8Array[] = [];
  const videoChunkMeta: Array<{
    samplesInChunk: number;
    sampleDescriptionIndex: number;
  }> = [];
  const videoSampleSizes: number[] = [];
  const videoDtsDeltas: number[] = [];
  const videoCtsOffsets: number[] = [];
  const videoSyncNumbers: number[] = [];
  let hasAnyCts = false;
  let globalVidSampleIdx = 0;

  for (let s = 0; s < infos.length; s += 1) {
    const segBytes = segments[s];
    const vt = infos[s].videoTrack!;
    videoSampleEntries.push(vt.sampleEntryBox);
    if (vt.hasCompositionOffsets) hasAnyCts = true;

    const segSampleSlices: Uint8Array[] = [];
    let segChunkByteLen = 0;

    for (let i = 0; i < vt.samples.length; i += 1) {
      const sp = vt.samples[i];
      let slice = segBytes.subarray(sp.offset, sp.offset + sp.size);
      if (i === 0) {
        slice = prependParameterSetsIfNeeded(slice, vt.spsList, vt.ppsList);
      }
      segSampleSlices.push(slice);
      segChunkByteLen += slice.byteLength;

      videoSampleSizes.push(slice.byteLength);
      const scaledDelta = Math.max(
        1,
        Math.round((sp.dtsDelta * VIDEO_TIMESCALE) / vt.timescale)
      );
      const scaledCts = Math.round(
        (sp.ctsOffset * VIDEO_TIMESCALE) / vt.timescale
      );
      videoDtsDeltas.push(scaledDelta);
      videoCtsOffsets.push(scaledCts);
      globalVidSampleIdx += 1;
      if (sp.isSync || i === 0) {
        videoSyncNumbers.push(globalVidSampleIdx);
      }
    }

    const chunkBuf = new Uint8Array(segChunkByteLen);
    let cPos = 0;
    for (const sl of segSampleSlices) {
      chunkBuf.set(sl, cPos);
      cPos += sl.byteLength;
    }
    videoChunkBuffers.push(chunkBuf);
    videoChunkMeta.push({
      samplesInChunk: vt.samples.length,
      sampleDescriptionIndex: s + 1,
    });
  }

  const totalVideoTicks = videoDtsDeltas.reduce((a, b) => a + b, 0);

  // Assemble audio chunks if present
  const audioSampleEntries: Uint8Array[] = [];
  const audioChunkBuffers: Uint8Array[] = [];
  const audioChunkMeta: Array<{
    samplesInChunk: number;
    sampleDescriptionIndex: number;
  }> = [];
  const audioSampleSizes: number[] = [];
  const audioDtsDeltas: number[] = [];
  let audioTimescale = 48000;

  if (allHaveAudio) {
    audioTimescale = infos[0].audioTrack!.timescale;
    for (let s = 0; s < infos.length; s += 1) {
      const segBytes = segments[s];
      const at = infos[s].audioTrack!;
      audioSampleEntries.push(at.sampleEntryBox);

      let segAudLen = 0;
      for (const sp of at.samples) segAudLen += sp.size;
      const chunkBuf = new Uint8Array(segAudLen);
      let cPos = 0;
      for (const sp of at.samples) {
        chunkBuf.set(segBytes.subarray(sp.offset, sp.offset + sp.size), cPos);
        cPos += sp.size;
        audioSampleSizes.push(sp.size);
        audioDtsDeltas.push(sp.dtsDelta);
      }
      audioChunkBuffers.push(chunkBuf);
      audioChunkMeta.push({
        samplesInChunk: at.samples.length,
        sampleDescriptionIndex: s + 1,
      });
    }
  }

  const totalAudioTicks = audioDtsDeltas.reduce((a, b) => a + b, 0);
  const audioDurationInMovieTs = allHaveAudio
    ? Math.round((totalAudioTicks * MOVIE_TIMESCALE) / audioTimescale)
    : 0;
  const movieDurationTicks = Math.max(totalVideoTicks, audioDurationInMovieTs);

  let totalMdatPayloadBytes = 0;
  for (const b of videoChunkBuffers) totalMdatPayloadBytes += b.byteLength;
  for (const b of audioChunkBuffers) totalMdatPayloadBytes += b.byteLength;
  const useLargeMdat = totalMdatPayloadBytes + 8 > 0xffffffff;
  const mdatHeaderSize = useLargeMdat ? 16 : 8;

  const buildMoovWithOffsets = (
    vidOffsets: number[],
    audOffsets: number[]
  ): Uint8Array => {
    const vidStblChildren: Uint8Array[] = [
      buildStsdBox(videoSampleEntries),
      buildSttsBox(videoDtsDeltas),
      ...(hasAnyCts ? [buildCttsBox(videoCtsOffsets)] : []),
      buildStssBox(videoSyncNumbers),
      buildStscBox(videoChunkMeta),
      buildStszBox(videoSampleSizes),
      buildCo64Box(vidOffsets),
    ];
    const vidStbl = makeBox("stbl", vidStblChildren);
    const vidMinf = makeBox("minf", [buildVmhdBox(), buildDinfBox(), vidStbl]);
    const vidMdia = makeBox("mdia", [
      buildMdhdBox(VIDEO_TIMESCALE, totalVideoTicks),
      buildHdlrBox("vide", "VideoHandler"),
      vidMinf,
    ]);
    const vidTrak = makeBox("trak", [
      buildTkhdBox({
        trackId: 1,
        durationInMovieTimescale: totalVideoTicks,
        width: firstVid.width,
        height: firstVid.height,
        isAudio: false,
      }),
      vidMdia,
    ]);

    const moovChildren: Uint8Array[] = [
      buildMvhdBox(MOVIE_TIMESCALE, movieDurationTicks, allHaveAudio ? 3 : 2),
      vidTrak,
    ];

    if (allHaveAudio) {
      const audStbl = makeBox("stbl", [
        buildStsdBox(audioSampleEntries),
        buildSttsBox(audioDtsDeltas),
        buildStscBox(audioChunkMeta),
        buildStszBox(audioSampleSizes),
        buildCo64Box(audOffsets),
      ]);
      const audMinf = makeBox("minf", [
        buildSmhdBox(),
        buildDinfBox(),
        audStbl,
      ]);
      const audMdia = makeBox("mdia", [
        buildMdhdBox(audioTimescale, totalAudioTicks),
        buildHdlrBox("soun", "SoundHandler"),
        audMinf,
      ]);
      const audTrak = makeBox("trak", [
        buildTkhdBox({
          trackId: 2,
          durationInMovieTimescale: audioDurationInMovieTs,
          width: 0,
          height: 0,
          isAudio: true,
        }),
        audMdia,
      ]);
      moovChildren.push(audTrak);
    }

    return makeBox("moov", moovChildren);
  };

  const ftyp = buildFtypBox();
  // Pass 1: measure exact moov size (co64 is fixed-width 8 bytes/chunk regardless of offset value!)
  const dummyMoov = buildMoovWithOffsets(
    new Array(videoChunkBuffers.length).fill(0),
    new Array(audioChunkBuffers.length).fill(0)
  );

  const mdatPayloadStart = ftyp.byteLength + dummyMoov.byteLength + mdatHeaderSize;
  const realVidOffsets: number[] = [];
  const realAudOffsets: number[] = [];
  let dataCursor = mdatPayloadStart;
  for (const b of videoChunkBuffers) {
    realVidOffsets.push(dataCursor);
    dataCursor += b.byteLength;
  }
  for (const b of audioChunkBuffers) {
    realAudOffsets.push(dataCursor);
    dataCursor += b.byteLength;
  }

  // Pass 2: build final moov with exact byte offsets
  const finalMoov = buildMoovWithOffsets(realVidOffsets, realAudOffsets);
  const totalFileSize =
    ftyp.byteLength +
    finalMoov.byteLength +
    mdatHeaderSize +
    totalMdatPayloadBytes;

  const out = new Uint8Array(totalFileSize);
  let writePos = 0;
  out.set(ftyp, writePos);
  writePos += ftyp.byteLength;
  out.set(finalMoov, writePos);
  writePos += finalMoov.byteLength;

  if (useLargeMdat) {
    writeU32BE(out, writePos, 1);
    writeAscii4(out, writePos + 4, "mdat");
    writeU64BE(out, writePos + 8, mdatHeaderSize + totalMdatPayloadBytes);
  } else {
    writeU32BE(out, writePos, mdatHeaderSize + totalMdatPayloadBytes);
    writeAscii4(out, writePos + 4, "mdat");
  }
  writePos += mdatHeaderSize;

  for (const b of videoChunkBuffers) {
    out.set(b, writePos);
    writePos += b.byteLength;
  }
  for (const b of audioChunkBuffers) {
    out.set(b, writePos);
    writePos += b.byteLength;
  }

  return out;
}

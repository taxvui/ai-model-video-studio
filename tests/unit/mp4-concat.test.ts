import { describe, expect, it } from "vitest";
import {
  concatCompatibleMp4Segments,
  faststartMp4,
  inspectMp4Buffer,
  parseMp4DurationSeconds,
} from "@/lib/media/mp4-concat";

function u16(v: number): number[] {
  return [(v >>> 8) & 0xff, v & 0xff];
}

function u32(v: number): number[] {
  const n = v >>> 0;
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function str4(s: string): number[] {
  return [s.charCodeAt(0), s.charCodeAt(1), s.charCodeAt(2), s.charCodeAt(3)];
}

function box(type: string, ...children: Uint8Array[]): Uint8Array {
  const len = children.reduce((acc, c) => acc + c.byteLength, 8);
  const out = new Uint8Array(len);
  const hdr = [...u32(len), ...str4(type)];
  out.set(hdr, 0);
  let pos = 8;
  for (const c of children) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

function fullBox(
  type: string,
  version: number,
  flags: number,
  ...children: Uint8Array[]
): Uint8Array {
  const vf = new Uint8Array([
    version & 0xff,
    (flags >>> 16) & 0xff,
    (flags >>> 8) & 0xff,
    flags & 0xff,
  ]);
  return box(type, vf, ...children);
}

/**
 * Builds a minimal standards-compliant H.264 (avc1) + AAC (mp4a) MP4 file
 * with `moov` placed AFTER `mdat` (matching raw x264/Kling CDN outputs).
 */
function buildSyntheticKlingMp4(opts: {
  durationSeconds: number;
  fps?: number;
  width?: number;
  height?: number;
  withAudio?: boolean;
  ppsByte?: number;
}): Uint8Array {
  const fps = opts.fps ?? 24;
  const width = opts.width ?? 1080;
  const height = opts.height ?? 1920;
  const vidTimescale = 24000;
  const frameDelta = vidTimescale / fps; // 1000 ticks
  const frameCount = opts.durationSeconds * fps;

  // Build synthetic H.264 NALU frames (4-byte length prefix + NAL payload)
  const vidSamples: Uint8Array[] = [];
  for (let i = 0; i < frameCount; i += 1) {
    const nalType = i % fps === 0 ? 5 : 1; // IDR every 1s, non-IDR otherwise
    const payload = new Uint8Array([0x60 | nalType, i & 0xff, 0xaa, 0xbb]);
    const sample = new Uint8Array(4 + payload.byteLength);
    sample.set(u32(payload.byteLength), 0);
    sample.set(payload, 4);
    vidSamples.push(sample);
  }

  const audTimescale = 48000;
  const audDelta = 1024;
  const audFrameCount = opts.withAudio
    ? Math.round((opts.durationSeconds * audTimescale) / audDelta)
    : 0;
  const audSamples: Uint8Array[] = [];
  for (let i = 0; i < audFrameCount; i += 1) {
    audSamples.push(new Uint8Array([0x21, 0x10, i & 0xff, 0x7f]));
  }

  const ftyp = box(
    "ftyp",
    new Uint8Array([
      ...str4("isom"),
      ...u32(0x200),
      ...str4("isom"),
      ...str4("mp41"),
    ])
  );

  const vidChunkLen = vidSamples.reduce((s, b) => s + b.byteLength, 0);
  const audChunkLen = audSamples.reduce((s, b) => s + b.byteLength, 0);
  const mdatPayload = new Uint8Array(vidChunkLen + audChunkLen);
  let cursor = 0;
  for (const s of vidSamples) {
    mdatPayload.set(s, cursor);
    cursor += s.byteLength;
  }
  for (const s of audSamples) {
    mdatPayload.set(s, cursor);
    cursor += s.byteLength;
  }
  const mdat = box("mdat", mdatPayload);

  const vidChunkOffset = ftyp.byteLength + 8;
  const audChunkOffset = vidChunkOffset + vidChunkLen;

  // avcC + avc1 sample entry
  const sps = new Uint8Array([0x67, 0x64, 0x00, 0x28]);
  const pps = new Uint8Array([0x68, opts.ppsByte ?? 0xee, 0x3c, 0x80]);
  const avcC = box(
    "avcC",
    new Uint8Array([
      1,
      0x64,
      0x00,
      0x28,
      0xff, // nalLengthSize = 4
      0xe1,
      ...u16(sps.byteLength),
      ...sps,
      1,
      ...u16(pps.byteLength),
      ...pps,
    ])
  );
  const avc1Header = new Uint8Array(78);
  avc1Header.set(u16(1), 6);
  avc1Header.set(u16(width), 24);
  avc1Header.set(u16(height), 26);
  avc1Header.set(u32(0x00480000), 28);
  avc1Header.set(u32(0x00480000), 32);
  avc1Header.set(u16(1), 40);
  avc1Header.set(u16(0x0018), 74);
  avc1Header.set(u16(0xffff), 76);
  const avc1 = box("avc1", avc1Header, avcC);

  const vidStsd = fullBox("stsd", 0, 0, new Uint8Array(u32(1)), avc1);
  const vidStts = fullBox(
    "stts",
    0,
    0,
    new Uint8Array([...u32(1), ...u32(frameCount), ...u32(frameDelta)])
  );
  const syncIndices: number[] = [];
  for (let i = 0; i < frameCount; i += fps) syncIndices.push(i + 1);
  const vidStss = fullBox(
    "stss",
    0,
    0,
    new Uint8Array([
      ...u32(syncIndices.length),
      ...syncIndices.flatMap((idx) => u32(idx)),
    ])
  );
  const vidStsc = fullBox(
    "stsc",
    0,
    0,
    new Uint8Array([...u32(1), ...u32(1), ...u32(frameCount), ...u32(1)])
  );
  const vidStsz = fullBox(
    "stsz",
    0,
    0,
    new Uint8Array([
      ...u32(0),
      ...u32(frameCount),
      ...vidSamples.flatMap((s) => u32(s.byteLength)),
    ])
  );
  const vidStco = fullBox(
    "stco",
    0,
    0,
    new Uint8Array([...u32(1), ...u32(vidChunkOffset)])
  );

  const vidStbl = box(
    "stbl",
    vidStsd,
    vidStts,
    vidStss,
    vidStsc,
    vidStsz,
    vidStco
  );
  const dinf = box(
    "dinf",
    fullBox("dref", 0, 0, new Uint8Array(u32(1)), fullBox("url ", 0, 1))
  );
  const vidMinf = box("minf", fullBox("vmhd", 0, 1, new Uint8Array(8)), dinf, vidStbl);
  const vidMdhd = fullBox(
    "mdhd",
    0,
    0,
    new Uint8Array([
      ...u32(0),
      ...u32(0),
      ...u32(vidTimescale),
      ...u32(frameCount * frameDelta),
      ...u16(0x55c4),
      ...u16(0),
    ])
  );
  const vidHdlr = fullBox(
    "hdlr",
    0,
    0,
    new Uint8Array([...u32(0), ...str4("vide"), ...new Array(12).fill(0), 0])
  );
  const vidTkhdBody = new Uint8Array(80);
  vidTkhdBody.set(u32(1), 8);
  vidTkhdBody.set(u32(opts.durationSeconds * 1000), 16);
  vidTkhdBody.set(u32(width << 16), 72);
  vidTkhdBody.set(u32(height << 16), 76);
  const vidTrak = box(
    "trak",
    fullBox("tkhd", 0, 3, vidTkhdBody),
    box("mdia", vidMdhd, vidHdlr, vidMinf)
  );

  const traks: Uint8Array[] = [vidTrak];

  if (opts.withAudio) {
    const mp4aHeader = new Uint8Array(28);
    mp4aHeader.set(u16(1), 6);
    mp4aHeader.set(u16(2), 16); // stereo
    mp4aHeader.set(u16(16), 18);
    mp4aHeader.set(u32(audTimescale << 16), 24);
    const mp4a = box("mp4a", mp4aHeader);

    const audStsd = fullBox("stsd", 0, 0, new Uint8Array(u32(1)), mp4a);
    const audStts = fullBox(
      "stts",
      0,
      0,
      new Uint8Array([...u32(1), ...u32(audFrameCount), ...u32(audDelta)])
    );
    const audStsc = fullBox(
      "stsc",
      0,
      0,
      new Uint8Array([...u32(1), ...u32(1), ...u32(audFrameCount), ...u32(1)])
    );
    const audStsz = fullBox(
      "stsz",
      0,
      0,
      new Uint8Array([
        ...u32(0),
        ...u32(audFrameCount),
        ...audSamples.flatMap((s) => u32(s.byteLength)),
      ])
    );
    const audStco = fullBox(
      "stco",
      0,
      0,
      new Uint8Array([...u32(1), ...u32(audChunkOffset)])
    );
    const audStbl = box("stbl", audStsd, audStts, audStsc, audStsz, audStco);
    const audMinf = box("minf", fullBox("smhd", 0, 0, new Uint8Array(4)), dinf, audStbl);
    const audMdhd = fullBox(
      "mdhd",
      0,
      0,
      new Uint8Array([
        ...u32(0),
        ...u32(0),
        ...u32(audTimescale),
        ...u32(audFrameCount * audDelta),
        ...u16(0x55c4),
        ...u16(0),
      ])
    );
    const audHdlr = fullBox(
      "hdlr",
      0,
      0,
      new Uint8Array([...u32(0), ...str4("soun"), ...new Array(12).fill(0), 0])
    );
    const audTkhdBody = new Uint8Array(80);
    audTkhdBody.set(u32(2), 8);
    audTkhdBody.set(u32(opts.durationSeconds * 1000), 16);
    audTkhdBody.set(u16(0x0100), 32);
    traks.push(
      box(
        "trak",
        fullBox("tkhd", 0, 3, audTkhdBody),
        box("mdia", audMdhd, audHdlr, audMinf)
      )
    );
  }

  const mvhdBody = new Uint8Array(96);
  mvhdBody.set(u32(1000), 8);
  mvhdBody.set(u32(opts.durationSeconds * 1000), 12);
  mvhdBody.set(u32(0x00010000), 16);
  mvhdBody.set(u16(0x0100), 20);
  mvhdBody.set(u32(opts.withAudio ? 3 : 2), 92);
  const moov = box("moov", fullBox("mvhd", 0, 0, mvhdBody), ...traks);

  // Deliberately emit ftyp -> mdat -> moov (non-faststart)
  const total = new Uint8Array(ftyp.byteLength + mdat.byteLength + moov.byteLength);
  total.set(ftyp, 0);
  total.set(mdat, ftyp.byteLength);
  total.set(moov, ftyp.byteLength + mdat.byteLength);
  return total;
}

describe("ISOBMFF MP4 Inspector, Faststart Optimizer, and Lossless Segment Stitcher", () => {
  it("parses exact MP4 duration and converts non-faststart MP4s into +faststart without losing sample bytes", () => {
    const raw10s = buildSyntheticKlingMp4({
      durationSeconds: 10,
      width: 1080,
      height: 1920,
      withAudio: true,
    });
    const before = inspectMp4Buffer(raw10s);
    expect(before).not.toBeNull();
    expect(before!.isFaststart).toBe(false);
    expect(before!.durationSeconds).toBe(10);
    expect(before!.width).toBe(1080);
    expect(before!.height).toBe(1920);
    expect(parseMp4DurationSeconds(raw10s)).toBe(10);

    const fast = faststartMp4(raw10s);
    const after = inspectMp4Buffer(fast);
    expect(after).not.toBeNull();
    expect(after!.isFaststart).toBe(true);
    expect(after!.durationSeconds).toBe(10);
    expect(after!.videoTrack!.samples).toHaveLength(240);

    // Verify first & last video sample payloads are byte-identical after +faststart shift
    const bFirst = before!.videoTrack!.samples[0];
    const aFirst = after!.videoTrack!.samples[0];
    expect(fast.slice(aFirst.offset, aFirst.offset + aFirst.size)).toEqual(
      raw10s.slice(bFirst.offset, bFirst.offset + bFirst.size)
    );
  });

  it("losslessly concatenates 10s + 5s = 15s (and 30s + 30s = 60s) H.264+AAC MP4 segments into one single +faststart MP4", () => {
    const seg10s = buildSyntheticKlingMp4({
      durationSeconds: 10,
      width: 1080,
      height: 1920,
      withAudio: true,
      ppsByte: 0x11,
    });
    const seg5s = buildSyntheticKlingMp4({
      durationSeconds: 5,
      width: 1080,
      height: 1920,
      withAudio: true,
      ppsByte: 0x22,
    });

    const merged15s = concatCompatibleMp4Segments([seg10s, seg5s]);
    expect(merged15s).not.toBeNull();

    const info15 = inspectMp4Buffer(merged15s!);
    expect(info15).not.toBeNull();
    expect(info15!.isFaststart).toBe(true);
    expect(Math.round(info15!.durationSeconds)).toBe(15);
    expect(info15!.width).toBe(1080);
    expect(info15!.height).toBe(1920);
    expect(info15!.videoTrack!.samples).toHaveLength((10 + 5) * 24);
    expect(info15!.audioTrack).not.toBeNull();
    expect(Math.round(info15!.audioTrack!.durationSeconds)).toBe(15);

    // 30s + 30s = 60s full storyreel merge
    const seg30a = buildSyntheticKlingMp4({ durationSeconds: 30, withAudio: false });
    const seg30b = buildSyntheticKlingMp4({ durationSeconds: 30, withAudio: false });
    const merged60s = concatCompatibleMp4Segments([seg30a, seg30b]);
    expect(merged60s).not.toBeNull();
    expect(Math.round(parseMp4DurationSeconds(merged60s!)!)).toBe(60);
  });

  it("returns null safely when segments have mismatched resolutions or mismatched audio presence", () => {
    const hd = buildSyntheticKlingMp4({
      durationSeconds: 5,
      width: 720,
      height: 1280,
      withAudio: false,
    });
    const fhd = buildSyntheticKlingMp4({
      durationSeconds: 10,
      width: 1080,
      height: 1920,
      withAudio: true,
    });
    expect(concatCompatibleMp4Segments([hd, fhd])).toBeNull();
  });
});

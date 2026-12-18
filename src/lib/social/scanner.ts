import type { AtlasAssetRecord, SocialPlatform, SocialVideoRecord } from "@/lib/db/types";
import {
  FACEBOOK_HOST_SUFFIXES,
  INSTAGRAM_HOST_SUFFIXES,
  SOCIAL_MEDIA_HOST_SUFFIXES,
  TIKTOK_HOST_SUFFIXES,
  validateSafeOutboundUrl,
} from "@/lib/security/ssrf";

export const MAX_SOCIAL_BATCH_URLS = 30;
const SCAN_CONCURRENCY = 4;
const MAX_HTML_BYTES = 4 * 1024 * 1024;
const MAX_REDIRECT_HOPS = 5;

const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export interface ExtractedSocialImage {
  platform: SocialPlatform;
  externalCode: string;
  title: string;
  subtitle: string;
  authorHandle: string;
  sourcePostUrl: string;
  remoteFullUrl: string;
  remoteThumbUrl: string;
  width: number | null;
  height: number | null;
  tags: string[];
}

export interface ExtractedSocialVideo {
  platform: SocialPlatform;
  externalCode: string;
  title: string;
  authorHandle: string;
  sourcePostUrl: string;
  remoteVideoUrl: string;
  remoteThumbUrl: string | null;
  mimeType: string;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  tags: string[];
  qualityLabel: string;
}

export interface SingleUrlScanReport {
  inputUrl: string;
  resolvedUrl?: string;
  platform: SocialPlatform | null;
  status: "succeeded" | "failed";
  images: ExtractedSocialImage[];
  videos: ExtractedSocialVideo[];
  errorMessage?: string;
}

export interface BatchSocialScanOptions {
  platformHint?: SocialPlatform;
  alsoSaveVideoCoversAsModels?: boolean;
  fetchImpl?: typeof fetch;
  isDevelopment?: boolean;
}

export interface BatchSocialScanResult {
  reports: SingleUrlScanReport[];
  images: ExtractedSocialImage[];
  videos: ExtractedSocialVideo[];
  summary: {
    totalUrls: number;
    succeededUrls: number;
    failedUrls: number;
    extractedImages: number;
    extractedVideos: number;
    byPlatform: Record<SocialPlatform, { images: number; videos: number }>;
  };
}

function matchesSuffix(host: string, suffixes: readonly string[]): boolean {
  const lower = host.toLowerCase();
  return suffixes.some((s) => lower === s || lower.endsWith(`.${s}`));
}

export function detectSocialPlatform(
  rawUrl: string,
  platformHint?: SocialPlatform
): SocialPlatform | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    if (matchesSuffix(host, TIKTOK_HOST_SUFFIXES)) return "tiktok";
    if (
      host === "instagram.com" ||
      host.endsWith(".instagram.com") ||
      host === "instagr.am" ||
      host.endsWith(".instagr.am") ||
      host === "cdninstagram.com" ||
      host.endsWith(".cdninstagram.com")
    ) {
      return "instagram";
    }
    if (
      host === "fbcdn.net" ||
      host.endsWith(".fbcdn.net")
    ) {
      if (platformHint === "instagram") return "instagram";
      if (
        /instagram|ig_cache_key|cdninstagram/i.test(parsed.pathname + parsed.search)
      ) {
        return "instagram";
      }
      return "facebook";
    }
    if (matchesSuffix(host, FACEBOOK_HOST_SUFFIXES)) return "facebook";
    if (matchesSuffix(host, INSTAGRAM_HOST_SUFFIXES)) return "instagram";
    return null;
  } catch {
    return null;
  }
}

export function parseSocialBatchInput(
  rawInput: string | string[],
  maxUrls = MAX_SOCIAL_BATCH_URLS
): string[] {
  const chunks = Array.isArray(rawInput)
    ? rawInput
    : rawInput.split(/[\r\n,\s]+/);

  const seen = new Set<string>();
  const out: string[] = [];

  for (const raw of chunks) {
    const trimmed = raw.trim().replace(/^[<"'(]+|[>"'),.;]+$/g, "");
    if (!trimmed || !/^https?:\/\//i.test(trimmed)) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") continue;
      // Preserve exact query parameters (CDN signatures depend on exact query strings!)
      const normalized = parsed.toString();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        out.push(normalized);
        if (out.length >= maxUrls) break;
      }
    } catch {
      // ignore invalid token
    }
  }
  return out;
}

export function decodeHtmlAndJsonEscapes(raw: string): string {
  return raw
    .replace(/\\u0026/gi, "&")
    .replace(/\\u0025/gi, "%")
    .replace(/\\u003d/gi, "=")
    .replace(/\\u002f/gi, "/")
    .replace(/\\\//g, "/")
    .replace(/&amp;/gi, "&")
    .replace(/&#x26;/gi, "&")
    .replace(/&#38;/gi, "&")
    .replace(/&quot;/gi, '"')
    .trim();
}

function sanitizeHttpMediaUrl(
  raw: string | null | undefined,
  isDevelopment = false
): string | null {
  if (!raw || typeof raw !== "string") return null;
  const cleaned = decodeHtmlAndJsonEscapes(raw);
  if (!/^https?:\/\//i.test(cleaned)) return null;
  try {
    const parsed = validateSafeOutboundUrl(cleaned, {
      extraAllowedHosts: [...SOCIAL_MEDIA_HOST_SUFFIXES],
      isDevelopment,
      allowHttpInDev: isDevelopment,
    });
    return parsed.toString();
  } catch {
    return null;
  }
}

function extractHashtags(text: string): string[] {
  const matches = text.match(/#[\p{L}\p{N}_]{2,40}/gu) ?? [];
  return Array.from(new Set(matches.map((t) => t.slice(1).toLowerCase()))).slice(
    0,
    8
  );
}

function shortStableHash(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const combined = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return combined.toString(36).padStart(10, "0").slice(0, 11);
}

function buildRefererForPlatform(platform: SocialPlatform): string {
  if (platform === "tiktok") return "https://www.tiktok.com/";
  if (platform === "instagram") return "https://www.instagram.com/";
  return "https://www.facebook.com/";
}

function inferDirectMediaKind(
  urlStr: string,
  contentType?: string | null
): "image" | "video" | null {
  const ct = (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (ct.startsWith("video/")) return "video";
  if (ct.startsWith("image/")) return "image";

  try {
    const parsed = new URL(urlStr);
    const lowerPath = parsed.pathname.toLowerCase();
    if (/\.(mp4|mov|m4v|webm)$/i.test(lowerPath)) return "video";
    if (/\.(jpe?g|png|webp|avif)$/i.test(lowerPath)) return "image";
    const mimeParam = (
      parsed.searchParams.get("mime_type") ??
      parsed.searchParams.get("efg") ??
      ""
    ).toLowerCase();
    if (mimeParam.includes("video")) return "video";
    if (mimeParam.includes("image")) return "image";
  } catch {
    // ignore
  }
  return null;
}

function isChallengeOrCaptchaGate(status: number, html: string, finalUrl: string): string | null {
  const lowerUrl = finalUrl.toLowerCase();
  if (
    lowerUrl.includes("/checkpoint/") ||
    lowerUrl.includes("/challenge/") ||
    lowerUrl.includes("captcha")
  ) {
    return "Platform returned a security/verification gate. Use a public post link or paste the direct CDN media URL.";
  }
  if (
    status === 403 ||
    status === 429 ||
    /<title>[^<]*(captcha|verify you are human|security check|access denied)[^<]*<\/title>/i.test(
      html
    )
  ) {
    return `Platform blocked automated metadata fetch (HTTP ${status}). Try a public post URL or paste the direct HD image/video CDN link.`;
  }
  return null;
}

async function fetchFollowingSafeRedirects(
  rawUrl: string,
  platform: SocialPlatform,
  fetchImpl: typeof fetch,
  isDevelopment = false,
  extraHeaders: Record<string, string> = {}
): Promise<{ finalUrl: string; status: number; contentType: string; text: string }> {
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    const safeUrl = validateSafeOutboundUrl(currentUrl, {
      extraAllowedHosts: [...SOCIAL_MEDIA_HOST_SUFFIXES],
      isDevelopment,
      allowHttpInDev: isDevelopment,
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 18_000);
    let res: Response;
    try {
      res = await fetchImpl(safeUrl.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent": BROWSER_USER_AGENT,
          Accept:
            "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9,vi;q=0.8",
          Referer: buildRefererForPlatform(platform),
          ...extraHeaders,
        },
      });
    } finally {
      clearTimeout(timer);
    }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) {
        throw new Error("Upstream redirect missing Location header.");
      }
      currentUrl = new URL(loc, safeUrl).toString();
      continue;
    }

    const contentType = res.headers.get("content-type") ?? "";
    const directKind = inferDirectMediaKind(safeUrl.toString(), contentType);
    if (directKind) {
      // Cancel body stream immediately so ZERO image/video binary data is downloaded!
      try {
        await res.body?.cancel();
      } catch {
        // ignore
      }
      return {
        finalUrl: safeUrl.toString(),
        status: res.status,
        contentType,
        text: "",
      };
    }

    const buf = await res.arrayBuffer();
    const clipped =
      buf.byteLength > MAX_HTML_BYTES ? buf.slice(0, MAX_HTML_BYTES) : buf;
    const text = new TextDecoder("utf-8", { fatal: false }).decode(clipped);
    return {
      finalUrl: safeUrl.toString(),
      status: res.status,
      contentType,
      text,
    };
  }

  throw new Error("Too many redirects while resolving social link.");
}

function extractMetaTags(html: string): Record<string, string> {
  const tags: Record<string, string> = {};
  const metaRe = /<meta\s+[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = metaRe.exec(html)) !== null) {
    const tag = m[0];
    const propMatch = /(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag);
    const contentMatch = /content\s*=\s*["']([^"']*)["']/i.exec(tag);
    if (propMatch && contentMatch) {
      const key = propMatch[1].trim().toLowerCase();
      const val = decodeHtmlAndJsonEscapes(contentMatch[1]);
      if (val && !tags[key]) {
        tags[key] = val;
      }
    }
  }
  return tags;
}

function extractScriptJsonById(html: string, id: string): unknown | null {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(
    `<script[^>]*\\bid=["']${escaped}["'][^>]*>([\\s\\S]*?)<\\/script>`,
    "i"
  );
  const match = re.exec(html);
  if (!match?.[1]) return null;
  try {
    return JSON.parse(match[1].trim());
  } catch {
    return null;
  }
}

function pickBestTikTokUrlFromList(urls: unknown, isDev: boolean): string | null {
  if (!Array.isArray(urls)) return null;
  const valid: string[] = [];
  for (const u of urls) {
    if (typeof u === "string") {
      const clean = sanitizeHttpMediaUrl(u, isDev);
      if (clean) valid.push(clean);
    }
  }
  if (valid.length === 0) return null;
  // Prefer non-shrink / original lossless image or non-watermarked CDN mirror first
  const lossless = valid.find(
    (u) => !/shrink|100x100|200x200|300x300/i.test(u) && /\.(jpeg|jpg|png|webp|mp4)/i.test(u)
  );
  return lossless ?? valid[0];
}

function extractTikTokFromItemStruct(
  item: Record<string, unknown>,
  sourcePostUrl: string,
  opts: BatchSocialScanOptions
): { images: ExtractedSocialImage[]; videos: ExtractedSocialVideo[] } {
  const isDev = Boolean(opts.isDevelopment);
  const id = String(item.id ?? shortStableHash(sourcePostUrl));
  const desc = String(item.desc ?? "").trim();
  const authorObj = (item.author ?? {}) as Record<string, unknown>;
  const authorHandle = String(
    authorObj.uniqueId ?? authorObj.nickname ?? "tiktok_creator"
  ).replace(/^@/, "");
  const tags = extractHashtags(desc);

  const images: ExtractedSocialImage[] = [];
  const videos: ExtractedSocialVideo[] = [];

  // 1. TikTok Photo Mode / Carousel (`imagePost.images`)
  const imagePost = item.imagePost as
    | { images?: Array<Record<string, unknown>> }
    | undefined;
  if (Array.isArray(imagePost?.images) && imagePost.images.length > 0) {
    imagePost.images.forEach((imgEntry, idx) => {
      const imageUrlObj = (imgEntry.imageURL ?? {}) as { urlList?: unknown };
      const displayObj = (imgEntry.displayImage ?? {}) as { urlList?: unknown };
      const fullUrl =
        pickBestTikTokUrlFromList(imageUrlObj.urlList, isDev) ??
        pickBestTikTokUrlFromList(displayObj.urlList, isDev);
      if (!fullUrl) return;
      const width =
        typeof imgEntry.imageWidth === "number" ? imgEntry.imageWidth : null;
      const height =
        typeof imgEntry.imageHeight === "number" ? imgEntry.imageHeight : null;

      images.push({
        platform: "tiktok",
        externalCode:
          imagePost.images!.length > 1 ? `TT-${id}-P${idx + 1}` : `TT-${id}`,
        title:
          desc.slice(0, 90) ||
          `TikTok @${authorHandle} #${idx + 1}`,
        subtitle: `@${authorHandle} · TikTok HD Photo${width && height ? ` (${width}×${height})` : ""}`,
        authorHandle,
        sourcePostUrl,
        remoteFullUrl: fullUrl,
        remoteThumbUrl: fullUrl,
        width,
        height,
        tags,
      });
    });
    return { images, videos };
  }

  // 2. TikTok Video (`video`) — choose highest resolution & highest bitrate stream
  const videoObj = (item.video ?? {}) as Record<string, unknown>;
  let bestVideoUrl: string | null = null;
  let bestWidth: number | null =
    typeof videoObj.width === "number" ? videoObj.width : null;
  let bestHeight: number | null =
    typeof videoObj.height === "number" ? videoObj.height : null;
  let bestBitrate = 0;
  let qualityLabel = "HD";

  if (Array.isArray(videoObj.bitrateInfo)) {
    for (const entry of videoObj.bitrateInfo as Array<Record<string, unknown>>) {
      const playAddr = (entry.PlayAddr ?? entry.playAddr ?? {}) as {
        UrlList?: unknown;
        urlList?: unknown;
        Width?: number;
        Height?: number;
      };
      const candidateUrl =
        pickBestTikTokUrlFromList(playAddr.UrlList ?? playAddr.urlList, isDev);
      if (!candidateUrl) continue;

      const w = typeof playAddr.Width === "number" ? playAddr.Width : bestWidth ?? 0;
      const h = typeof playAddr.Height === "number" ? playAddr.Height : bestHeight ?? 0;
      const br = typeof entry.Bitrate === "number" ? entry.Bitrate : 0;
      const pixels = w * h;
      const currentPixels = (bestWidth ?? 0) * (bestHeight ?? 0);

      if (
        !bestVideoUrl ||
        pixels > currentPixels ||
        (pixels === currentPixels && br > bestBitrate)
      ) {
        bestVideoUrl = candidateUrl;
        if (w > 0) bestWidth = w;
        if (h > 0) bestHeight = h;
        bestBitrate = br;
        qualityLabel = String(entry.GearName ?? (Math.max(w, h) >= 1080 ? "1080p HD" : "HD"));
      }
    }
  }

  if (!bestVideoUrl) {
    const playAddrObj = videoObj.playAddr as { urlList?: unknown; UrlList?: unknown } | string | undefined;
    const downloadAddrObj = videoObj.downloadAddr as { urlList?: unknown; UrlList?: unknown } | string | undefined;

    if (typeof playAddrObj === "string") {
      bestVideoUrl = sanitizeHttpMediaUrl(playAddrObj, isDev);
    } else if (playAddrObj && typeof playAddrObj === "object") {
      bestVideoUrl = pickBestTikTokUrlFromList(
        playAddrObj.urlList ?? playAddrObj.UrlList,
        isDev
      );
    }
    if (!bestVideoUrl && typeof downloadAddrObj === "string") {
      bestVideoUrl = sanitizeHttpMediaUrl(downloadAddrObj, isDev);
    } else if (!bestVideoUrl && downloadAddrObj && typeof downloadAddrObj === "object") {
      bestVideoUrl = pickBestTikTokUrlFromList(
        downloadAddrObj.urlList ?? downloadAddrObj.UrlList,
        isDev
      );
    }
  }

  const coverCandidates = [
    videoObj.originCover,
    videoObj.cover,
    videoObj.dynamicCover,
  ];
  let bestCoverUrl: string | null = null;
  for (const c of coverCandidates) {
    if (typeof c === "string") {
      const clean = sanitizeHttpMediaUrl(c, isDev);
      if (clean) {
        bestCoverUrl = clean;
        break;
      }
    } else if (c && typeof c === "object") {
      const clean = pickBestTikTokUrlFromList(
        (c as { urlList?: unknown; UrlList?: unknown }).urlList ??
          (c as { urlList?: unknown; UrlList?: unknown }).UrlList,
        isDev
      );
      if (clean) {
        bestCoverUrl = clean;
        break;
      }
    }
  }

  const durationSeconds =
    typeof videoObj.duration === "number" && videoObj.duration > 0
      ? videoObj.duration
      : null;

  if (bestVideoUrl) {
    videos.push({
      platform: "tiktok",
      externalCode: `TT-VID-${id}`,
      title: desc.slice(0, 110) || `TikTok Video @${authorHandle}`,
      authorHandle,
      sourcePostUrl,
      remoteVideoUrl: bestVideoUrl,
      remoteThumbUrl: bestCoverUrl,
      mimeType: "video/mp4",
      width: bestWidth,
      height: bestHeight,
      durationSeconds,
      tags,
      qualityLabel,
    });

    if (opts.alsoSaveVideoCoversAsModels && bestCoverUrl) {
      images.push({
        platform: "tiktok",
        externalCode: `TT-COVER-${id}`,
        title: desc.slice(0, 90) || `TikTok Cover @${authorHandle}`,
        subtitle: `@${authorHandle} · TikTok Origin Cover`,
        authorHandle,
        sourcePostUrl,
        remoteFullUrl: bestCoverUrl,
        remoteThumbUrl: bestCoverUrl,
        width: bestWidth,
        height: bestHeight,
        tags,
      });
    }
  }

  return { images, videos };
}

async function scanTikTokUrl(
  inputUrl: string,
  fetchImpl: typeof fetch,
  opts: BatchSocialScanOptions
): Promise<SingleUrlScanReport> {
  const isDev = Boolean(opts.isDevelopment);
  const directKind = inferDirectMediaKind(inputUrl);
  if (directKind === "image") {
    const clean = sanitizeHttpMediaUrl(inputUrl, isDev);
    if (!clean) {
      return {
        inputUrl,
        platform: "tiktok",
        status: "failed",
        images: [],
        videos: [],
        errorMessage: "Disallowed or invalid TikTok image URL.",
      };
    }
    const code = `TT-IMG-${shortStableHash(clean)}`;
    return {
      inputUrl,
      resolvedUrl: clean,
      platform: "tiktok",
      status: "succeeded",
      images: [
        {
          platform: "tiktok",
          externalCode: code,
          title: `TikTok HD Image (${code})`,
          subtitle: "TikTok Direct CDN",
          authorHandle: "tiktok",
          sourcePostUrl: clean,
          remoteFullUrl: clean,
          remoteThumbUrl: clean,
          width: null,
          height: null,
          tags: ["tiktok"],
        },
      ],
      videos: [],
    };
  }
  if (directKind === "video") {
    const clean = sanitizeHttpMediaUrl(inputUrl, isDev);
    if (!clean) {
      return {
        inputUrl,
        platform: "tiktok",
        status: "failed",
        images: [],
        videos: [],
        errorMessage: "Disallowed or invalid TikTok video URL.",
      };
    }
    const code = `TT-VID-${shortStableHash(clean)}`;
    return {
      inputUrl,
      resolvedUrl: clean,
      platform: "tiktok",
      status: "succeeded",
      images: [],
      videos: [
        {
          platform: "tiktok",
          externalCode: code,
          title: `TikTok Direct HD Video (${code})`,
          authorHandle: "tiktok",
          sourcePostUrl: clean,
          remoteVideoUrl: clean,
          remoteThumbUrl: null,
          mimeType: "video/mp4",
          width: null,
          height: null,
          durationSeconds: null,
          tags: ["tiktok"],
          qualityLabel: "Direct CDN",
        },
      ],
    };
  }

  const page = await fetchFollowingSafeRedirects(
    inputUrl,
    "tiktok",
    fetchImpl,
    isDev
  );

  const probedDirectKind = inferDirectMediaKind(page.finalUrl, page.contentType);
  if (probedDirectKind === "image" || probedDirectKind === "video") {
    return scanTikTokUrl(
      page.finalUrl + (probedDirectKind === "video" && !/\.mp4/i.test(page.finalUrl) ? "" : ""),
      fetchImpl,
      opts
    );
  }

  // 1. Parse __UNIVERSAL_DATA_FOR_REHYDRATION__
  const universal = extractScriptJsonById(
    page.text,
    "__UNIVERSAL_DATA_FOR_REHYDRATION__"
  ) as Record<string, unknown> | null;
  const defaultScope = (universal?.__DEFAULT_SCOPE__ ?? {}) as Record<
    string,
    unknown
  >;
  const videoDetail = (defaultScope["webapp.video-detail"] ?? {}) as {
    itemInfo?: { itemStruct?: Record<string, unknown> };
  };
  if (videoDetail?.itemInfo?.itemStruct) {
    const extracted = extractTikTokFromItemStruct(
      videoDetail.itemInfo.itemStruct,
      page.finalUrl,
      opts
    );
    if (extracted.images.length > 0 || extracted.videos.length > 0) {
      return {
        inputUrl,
        resolvedUrl: page.finalUrl,
        platform: "tiktok",
        status: "succeeded",
        ...extracted,
      };
    }
  }

  // 2. Parse SIGI_STATE
  const sigi = extractScriptJsonById(page.text, "SIGI_STATE") as {
    ItemModule?: Record<string, Record<string, unknown>>;
  } | null;
  if (sigi?.ItemModule) {
    const firstItem = Object.values(sigi.ItemModule)[0];
    if (firstItem) {
      const extracted = extractTikTokFromItemStruct(
        firstItem,
        page.finalUrl,
        opts
      );
      if (extracted.images.length > 0 || extracted.videos.length > 0) {
        return {
          inputUrl,
          resolvedUrl: page.finalUrl,
          platform: "tiktok",
          status: "succeeded",
          ...extracted,
        };
      }
    }
  }

  // 3. OpenGraph + public TikTok oEmbed fallback (never bypasses anti-bot!)
  const meta = extractMetaTags(page.text);
  const ogVideo = sanitizeHttpMediaUrl(
    meta["og:video:secure_url"] ?? meta["og:video"] ?? meta["og:video:url"],
    isDev
  );
  const ogImage = sanitizeHttpMediaUrl(
    meta["og:image:secure_url"] ?? meta["og:image"],
    isDev
  );
  const idMatch = /\/(?:video|photo)\/(\d+)/.exec(page.finalUrl);
  const postId = idMatch?.[1] ?? shortStableHash(page.finalUrl);
  const handleMatch = /tiktok\.com\/@([^/?#]+)/i.exec(page.finalUrl);
  const authorHandle = handleMatch?.[1] ?? "tiktok_creator";
  const isPhotoPost = /\/photo\/\d+/.test(page.finalUrl);

  if (ogVideo) {
    return {
      inputUrl,
      resolvedUrl: page.finalUrl,
      platform: "tiktok",
      status: "succeeded",
      images:
        opts.alsoSaveVideoCoversAsModels && ogImage
          ? [
              {
                platform: "tiktok",
                externalCode: `TT-COVER-${postId}`,
                title: meta["og:title"] || `TikTok Cover @${authorHandle}`,
                subtitle: `@${authorHandle} · TikTok Cover`,
                authorHandle,
                sourcePostUrl: page.finalUrl,
                remoteFullUrl: ogImage,
                remoteThumbUrl: ogImage,
                width: Number(meta["og:video:width"]) || null,
                height: Number(meta["og:video:height"]) || null,
                tags: extractHashtags(meta["og:description"] ?? ""),
              },
            ]
          : [],
      videos: [
        {
          platform: "tiktok",
          externalCode: `TT-VID-${postId}`,
          title:
            meta["og:description"]?.slice(0, 110) ||
            meta["og:title"] ||
            `TikTok Video @${authorHandle}`,
          authorHandle,
          sourcePostUrl: page.finalUrl,
          remoteVideoUrl: ogVideo,
          remoteThumbUrl: ogImage,
          mimeType: "video/mp4",
          width: Number(meta["og:video:width"]) || null,
          height: Number(meta["og:video:height"]) || null,
          durationSeconds: null,
          tags: extractHashtags(meta["og:description"] ?? ""),
          qualityLabel: "HD",
        },
      ],
    };
  }

  if (isPhotoPost && ogImage) {
    return {
      inputUrl,
      resolvedUrl: page.finalUrl,
      platform: "tiktok",
      status: "succeeded",
      images: [
        {
          platform: "tiktok",
          externalCode: `TT-${postId}`,
          title:
            meta["og:description"]?.slice(0, 90) ||
            meta["og:title"] ||
            `TikTok Photo @${authorHandle}`,
          subtitle: `@${authorHandle} · TikTok Photo`,
          authorHandle,
          sourcePostUrl: page.finalUrl,
          remoteFullUrl: ogImage,
          remoteThumbUrl: ogImage,
          width: Number(meta["og:image:width"]) || null,
          height: Number(meta["og:image:height"]) || null,
          tags: extractHashtags(meta["og:description"] ?? ""),
        },
      ],
      videos: [],
    };
  }

  // Public TikTok oEmbed endpoint (returns high-res thumbnail_url + author_name + title for public posts)
  try {
    const oembedUrl = `https://www.tiktok.com/oembed?url=${encodeURIComponent(page.finalUrl)}`;
    const oembedRes = await fetchFollowingSafeRedirects(
      oembedUrl,
      "tiktok",
      fetchImpl,
      isDev,
      { Accept: "application/json" }
    );
    if (oembedRes.status === 200 && oembedRes.text.trim().startsWith("{")) {
      const oembed = JSON.parse(oembedRes.text) as {
        title?: string;
        author_name?: string;
        author_unique_id?: string;
        thumbnail_url?: string;
        thumbnail_width?: number;
        thumbnail_height?: number;
      };
      const thumb = sanitizeHttpMediaUrl(oembed.thumbnail_url, isDev);
      if (thumb && (isPhotoPost || opts.alsoSaveVideoCoversAsModels)) {
        const handle = oembed.author_unique_id || oembed.author_name || authorHandle;
        return {
          inputUrl,
          resolvedUrl: page.finalUrl,
          platform: "tiktok",
          status: "succeeded",
          images: [
            {
              platform: "tiktok",
              externalCode: `TT-${postId}`,
              title: (oembed.title || `TikTok @${handle}`).slice(0, 90),
              subtitle: `@${handle} · TikTok oEmbed HD`,
              authorHandle: handle,
              sourcePostUrl: page.finalUrl,
              remoteFullUrl: thumb,
              remoteThumbUrl: thumb,
              width: oembed.thumbnail_width ?? null,
              height: oembed.thumbnail_height ?? null,
              tags: extractHashtags(oembed.title ?? ""),
            },
          ],
          videos: [],
        };
      }
    }
  } catch {
    // ignore oembed failure
  }

  const gateMsg = isChallengeOrCaptchaGate(page.status, page.text, page.finalUrl);
  return {
    inputUrl,
    resolvedUrl: page.finalUrl,
    platform: "tiktok",
    status: "failed",
    images: [],
    videos: [],
    errorMessage:
      gateMsg ??
      "Không tìm thấy luồng video/ảnh công khai từ link TikTok này (bài viết riêng tư hoặc cần dán trực tiếp link CDN HD).",
  };
}

function pickBestInstagramDisplayResource(
  node: Record<string, unknown>,
  isDev: boolean
): { url: string | null; width: number | null; height: number | null } {
  let bestUrl: string | null = null;
  let bestW: number | null = null;
  let bestH: number | null = null;

  const candidates = Array.isArray(node.display_resources)
    ? (node.display_resources as Array<Record<string, unknown>>)
    : Array.isArray((node.image_versions2 as { candidates?: unknown })?.candidates)
      ? ((node.image_versions2 as { candidates: Array<Record<string, unknown>> }).candidates)
      : [];

  for (const c of candidates) {
    const rawSrc = (c.src ?? c.url) as string | undefined;
    const clean = sanitizeHttpMediaUrl(rawSrc, isDev);
    if (!clean) continue;
    const w = Number(c.config_width ?? c.width ?? 0) || null;
    const h = Number(c.config_height ?? c.height ?? 0) || null;
    if (!bestUrl || (w ?? 0) * (h ?? 0) > (bestW ?? 0) * (bestH ?? 0)) {
      bestUrl = clean;
      bestW = w;
      bestH = h;
    }
  }

  if (!bestUrl && typeof node.display_url === "string") {
    bestUrl = sanitizeHttpMediaUrl(node.display_url, isDev);
    const dims = (node.dimensions ?? {}) as { width?: number; height?: number };
    bestW = typeof dims.width === "number" ? dims.width : null;
    bestH = typeof dims.height === "number" ? dims.height : null;
  }

  return { url: bestUrl, width: bestW, height: bestH };
}

function extractInstagramMediaFromShortcodeMedia(
  media: Record<string, unknown>,
  shortcode: string,
  sourcePostUrl: string,
  opts: BatchSocialScanOptions
): { images: ExtractedSocialImage[]; videos: ExtractedSocialVideo[] } {
  const isDev = Boolean(opts.isDevelopment);
  const owner = (media.owner ?? {}) as Record<string, unknown>;
  const authorHandle = String(owner.username ?? "instagram_creator").replace(
    /^@/,
    ""
  );

  let caption = "";
  const captionEdges = (
    media.edge_media_to_caption as {
      edges?: Array<{ node?: { text?: string } }>;
    }
  )?.edges;
  if (Array.isArray(captionEdges) && captionEdges[0]?.node?.text) {
    caption = String(captionEdges[0].node.text).trim();
  } else if (
    typeof (media.caption as { text?: string } | undefined)?.text === "string"
  ) {
    caption = String((media.caption as { text: string }).text).trim();
  }
  const tags = extractHashtags(caption);

  const images: ExtractedSocialImage[] = [];
  const videos: ExtractedSocialVideo[] = [];

  const processSingleNode = (node: Record<string, unknown>, idxSuffix = "") => {
    const isVideo =
      Boolean(node.is_video) ||
      typeof node.video_url === "string" ||
      Array.isArray(node.video_versions);
    const bestImg = pickBestInstagramDisplayResource(node, isDev);

    if (isVideo) {
      let bestVideoUrl: string | null = null;
      let vw = bestImg.width;
      let vh = bestImg.height;

      if (Array.isArray(node.video_versions)) {
        let bestPixels = 0;
        for (const v of node.video_versions as Array<Record<string, unknown>>) {
          const clean = sanitizeHttpMediaUrl(v.url as string | undefined, isDev);
          if (!clean) continue;
          const w = Number(v.width ?? 0);
          const h = Number(v.height ?? 0);
          if (!bestVideoUrl || w * h > bestPixels) {
            bestVideoUrl = clean;
            bestPixels = w * h;
            if (w > 0) vw = w;
            if (h > 0) vh = h;
          }
        }
      }
      if (!bestVideoUrl && typeof node.video_url === "string") {
        bestVideoUrl = sanitizeHttpMediaUrl(node.video_url, isDev);
      }

      if (bestVideoUrl) {
        const dur =
          typeof node.video_duration === "number" && node.video_duration > 0
            ? node.video_duration
            : null;
        videos.push({
          platform: "instagram",
          externalCode: `IG-VID-${shortcode}${idxSuffix}`,
          title:
            caption.slice(0, 110) ||
            `Instagram Reel/Video @${authorHandle}${idxSuffix}`,
          authorHandle,
          sourcePostUrl,
          remoteVideoUrl: bestVideoUrl,
          remoteThumbUrl: bestImg.url,
          mimeType: "video/mp4",
          width: vw,
          height: vh,
          durationSeconds: dur,
          tags,
          qualityLabel:
            Math.max(vw ?? 0, vh ?? 0) >= 1080 ? "1080p HD" : "HD",
        });

        if (opts.alsoSaveVideoCoversAsModels && bestImg.url) {
          images.push({
            platform: "instagram",
            externalCode: `IG-COVER-${shortcode}${idxSuffix}`,
            title: caption.slice(0, 90) || `Instagram Cover @${authorHandle}`,
            subtitle: `@${authorHandle} · Instagram Cover`,
            authorHandle,
            sourcePostUrl,
            remoteFullUrl: bestImg.url,
            remoteThumbUrl: bestImg.url,
            width: bestImg.width,
            height: bestImg.height,
            tags,
          });
        }
      }
      return;
    }

    if (bestImg.url) {
      images.push({
        platform: "instagram",
        externalCode: `IG-${shortcode}${idxSuffix}`,
        title:
          caption.slice(0, 90) ||
          `Instagram @${authorHandle}${idxSuffix}`,
        subtitle: `@${authorHandle} · Instagram HD${
          bestImg.width && bestImg.height
            ? ` (${bestImg.width}×${bestImg.height})`
            : ""
        }`,
        authorHandle,
        sourcePostUrl,
        remoteFullUrl: bestImg.url,
        remoteThumbUrl: bestImg.url,
        width: bestImg.width,
        height: bestImg.height,
        tags,
      });
    }
  };

  const sidecarEdges = (
    media.edge_sidecar_to_children as {
      edges?: Array<{ node?: Record<string, unknown> }>;
    }
  )?.edges;
  const carouselMedia = Array.isArray(media.carousel_media)
    ? (media.carousel_media as Array<Record<string, unknown>>)
    : null;

  if (Array.isArray(sidecarEdges) && sidecarEdges.length > 0) {
    sidecarEdges.forEach((edge, i) => {
      if (edge?.node) processSingleNode(edge.node, `-${i + 1}`);
    });
  } else if (carouselMedia && carouselMedia.length > 0) {
    carouselMedia.forEach((item, i) => {
      processSingleNode(item, `-${i + 1}`);
    });
  } else {
    processSingleNode(media, "");
  }

  return { images, videos };
}

function findShortcodeMediaInHtml(html: string): Record<string, unknown> | null {
  // Look for embedded JSON in Instagram /embed/captioned/ or post hydration scripts
  const patterns = [
    /"xdt_shortcode_media"\s*:\s*(\{[\s\S]*?\})\s*,\s*"extensions"/,
    /"shortcode_media"\s*:\s*(\{[\s\S]*?\})\s*\}\s*\)/,
    /window\.__additionalDataLoaded\s*\(\s*['"][^'"]+['"]\s*,\s*(\{[\s\S]*?\})\s*\)\s*;/,
  ];

  for (const re of patterns) {
    const m = re.exec(html);
    if (!m?.[1]) continue;
    try {
      const parsed = JSON.parse(m[1]) as Record<string, unknown>;
      if (parsed.shortcode_media && typeof parsed.shortcode_media === "object") {
        return parsed.shortcode_media as Record<string, unknown>;
      }
      const graphql = parsed.graphql as
        | { shortcode_media?: Record<string, unknown> }
        | undefined;
      if (graphql?.shortcode_media) {
        return graphql.shortcode_media;
      }
      if ("display_url" in parsed || "video_url" in parsed || "is_video" in parsed) {
        return parsed;
      }
    } catch {
      // try next pattern
    }
  }

  // Also check escaped contextJSON inside Instagram embed page (`contextJSON":"{...}"`)
  const ctxMatch = /"contextJSON"\s*:\s*"(\{[\s\S]*?\})"\s*[,}]/.exec(html);
  if (ctxMatch?.[1]) {
    try {
      const unescapedJsonStr = JSON.parse(`"${ctxMatch[1]}"`) as string;
      const ctxObj = JSON.parse(unescapedJsonStr) as {
        gql_data?: {
          shortcode_media?: Record<string, unknown>;
          xdt_shortcode_media?: Record<string, unknown>;
        };
      };
      const media =
        ctxObj?.gql_data?.shortcode_media ??
        ctxObj?.gql_data?.xdt_shortcode_media;
      if (media) return media;
    } catch {
      // ignore
    }
  }

  return null;
}

async function scanInstagramUrl(
  inputUrl: string,
  fetchImpl: typeof fetch,
  opts: BatchSocialScanOptions
): Promise<SingleUrlScanReport> {
  const isDev = Boolean(opts.isDevelopment);
  const directKind = inferDirectMediaKind(inputUrl);
  if (directKind === "image" || directKind === "video") {
    const clean = sanitizeHttpMediaUrl(inputUrl, isDev);
    if (!clean) {
      return {
        inputUrl,
        platform: "instagram",
        status: "failed",
        images: [],
        videos: [],
        errorMessage: "Disallowed or invalid Instagram CDN URL.",
      };
    }
    const code = `IG-${directKind === "video" ? "VID" : "IMG"}-${shortStableHash(clean)}`;
    return {
      inputUrl,
      resolvedUrl: clean,
      platform: "instagram",
      status: "succeeded",
      images:
        directKind === "image"
          ? [
              {
                platform: "instagram",
                externalCode: code,
                title: `Instagram HD Image (${code})`,
                subtitle: "Instagram Direct CDN",
                authorHandle: "instagram",
                sourcePostUrl: clean,
                remoteFullUrl: clean,
                remoteThumbUrl: clean,
                width: null,
                height: null,
                tags: ["instagram"],
              },
            ]
          : [],
      videos:
        directKind === "video"
          ? [
              {
                platform: "instagram",
                externalCode: code,
                title: `Instagram HD Video (${code})`,
                authorHandle: "instagram",
                sourcePostUrl: clean,
                remoteVideoUrl: clean,
                remoteThumbUrl: null,
                mimeType: "video/mp4",
                width: null,
                height: null,
                durationSeconds: null,
                tags: ["instagram"],
                qualityLabel: "Direct CDN",
              },
            ]
          : [],
    };
  }

  const scMatch = /instagram\.com\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i.exec(
    inputUrl
  );
  const shortcode = scMatch?.[1] ?? shortStableHash(inputUrl);
  const canonicalPostUrl = scMatch
    ? `https://www.instagram.com/p/${shortcode}/`
    : inputUrl;

  // 1. Try public embed page first (`/p/<shortcode>/embed/captioned/`) — publicly accessible without login for public posts & carousels!
  if (scMatch) {
    try {
      const embedUrl = `https://www.instagram.com/p/${shortcode}/embed/captioned/`;
      const embedPage = await fetchFollowingSafeRedirects(
        embedUrl,
        "instagram",
        fetchImpl,
        isDev
      );
      if (embedPage.status === 200 && embedPage.text) {
        const mediaNode = findShortcodeMediaInHtml(embedPage.text);
        if (mediaNode) {
          const extracted = extractInstagramMediaFromShortcodeMedia(
            mediaNode,
            shortcode,
            canonicalPostUrl,
            opts
          );
          if (extracted.images.length > 0 || extracted.videos.length > 0) {
            return {
              inputUrl,
              resolvedUrl: canonicalPostUrl,
              platform: "instagram",
              status: "succeeded",
              ...extracted,
            };
          }
        }

        // Fallback regex on embed HTML (`EmbeddedMediaImage` srcset largest width & `video_url`)
        const videoUrlMatch = /"video_url"\s*:\s*"([^"]+)"/.exec(embedPage.text);
        const directEmbedVideo = videoUrlMatch?.[1]
          ? sanitizeHttpMediaUrl(videoUrlMatch[1], isDev)
          : null;

        let bestSrcsetImg: string | null = null;
        let bestSrcsetW = 0;
        const imgTagRe = /<img[^>]+class="[^"]*EmbeddedMediaImage[^"]*"[^>]*>/gi;
        let imgMatch: RegExpExecArray | null;
        while ((imgMatch = imgTagRe.exec(embedPage.text)) !== null) {
          const tag = imgMatch[0];
          const srcsetMatch = /srcset="([^"]+)"/i.exec(tag);
          if (srcsetMatch?.[1]) {
            const parts = decodeHtmlAndJsonEscapes(srcsetMatch[1]).split(",");
            for (const part of parts) {
              const [u, wStr] = part.trim().split(/\s+/);
              const w = Number.parseInt((wStr ?? "").replace(/[^\d]/g, ""), 10) || 0;
              const clean = sanitizeHttpMediaUrl(u, isDev);
              if (clean && w >= bestSrcsetW) {
                bestSrcsetImg = clean;
                bestSrcsetW = w;
              }
            }
          }
          if (!bestSrcsetImg) {
            const srcMatch = /src="([^"]+)"/i.exec(tag);
            bestSrcsetImg = sanitizeHttpMediaUrl(srcMatch?.[1], isDev);
          }
        }

        const userMatch = /class="UsernameText"[^>]*>([^<]+)</i.exec(embedPage.text);
        const authorHandle = (userMatch?.[1]?.trim() || "instagram_creator").replace(
          /^@/,
          ""
        );

        if (directEmbedVideo) {
          return {
            inputUrl,
            resolvedUrl: canonicalPostUrl,
            platform: "instagram",
            status: "succeeded",
            images:
              opts.alsoSaveVideoCoversAsModels && bestSrcsetImg
                ? [
                    {
                      platform: "instagram",
                      externalCode: `IG-COVER-${shortcode}`,
                      title: `Instagram Cover @${authorHandle}`,
                      subtitle: `@${authorHandle} · Instagram Cover`,
                      authorHandle,
                      sourcePostUrl: canonicalPostUrl,
                      remoteFullUrl: bestSrcsetImg,
                      remoteThumbUrl: bestSrcsetImg,
                      width: bestSrcsetW || null,
                      height: null,
                      tags: ["instagram"],
                    },
                  ]
                : [],
            videos: [
              {
                platform: "instagram",
                externalCode: `IG-VID-${shortcode}`,
                title: `Instagram Reel/Video @${authorHandle}`,
                authorHandle,
                sourcePostUrl: canonicalPostUrl,
                remoteVideoUrl: directEmbedVideo,
                remoteThumbUrl: bestSrcsetImg,
                mimeType: "video/mp4",
                width: bestSrcsetW || null,
                height: null,
                durationSeconds: null,
                tags: ["instagram"],
                qualityLabel: "HD",
              },
            ],
          };
        }

        if (bestSrcsetImg && !/\/reel(s)?\//i.test(inputUrl)) {
          return {
            inputUrl,
            resolvedUrl: canonicalPostUrl,
            platform: "instagram",
            status: "succeeded",
            images: [
              {
                platform: "instagram",
                externalCode: `IG-${shortcode}`,
                title: `Instagram @${authorHandle} (${shortcode})`,
                subtitle: `@${authorHandle} · Instagram HD${bestSrcsetW ? ` (${bestSrcsetW}px)` : ""}`,
                authorHandle,
                sourcePostUrl: canonicalPostUrl,
                remoteFullUrl: bestSrcsetImg,
                remoteThumbUrl: bestSrcsetImg,
                width: bestSrcsetW || null,
                height: null,
                tags: ["instagram"],
              },
            ],
            videos: [],
          };
        }
      }
    } catch {
      // Continue to main page OpenGraph check
    }
  }

  // 2. Fetch main post page and inspect hydration JSON + OpenGraph meta tags
  const page = await fetchFollowingSafeRedirects(
    inputUrl,
    "instagram",
    fetchImpl,
    isDev
  );

  const shortcodeNode = findShortcodeMediaInHtml(page.text);
  if (shortcodeNode) {
    const extracted = extractInstagramMediaFromShortcodeMedia(
      shortcodeNode,
      shortcode,
      page.finalUrl,
      opts
    );
    if (extracted.images.length > 0 || extracted.videos.length > 0) {
      return {
        inputUrl,
        resolvedUrl: page.finalUrl,
        platform: "instagram",
        status: "succeeded",
        ...extracted,
      };
    }
  }

  const meta = extractMetaTags(page.text);
  const ogVideo = sanitizeHttpMediaUrl(
    meta["og:video:secure_url"] ?? meta["og:video"] ?? meta["og:video:url"],
    isDev
  );
  const ogImage = sanitizeHttpMediaUrl(
    meta["og:image:secure_url"] ?? meta["og:image"],
    isDev
  );
  const titleText = meta["og:title"] || meta["twitter:title"] || `Instagram ${shortcode}`;
  const authorFromTitle =
    /@([A-Za-z0-9._]+)/.exec(meta["og:description"] ?? titleText)?.[1] ??
    "instagram_creator";

  if (ogVideo) {
    return {
      inputUrl,
      resolvedUrl: page.finalUrl,
      platform: "instagram",
      status: "succeeded",
      images:
        opts.alsoSaveVideoCoversAsModels && ogImage
          ? [
              {
                platform: "instagram",
                externalCode: `IG-COVER-${shortcode}`,
                title: titleText.slice(0, 90),
                subtitle: `@${authorFromTitle} · Instagram Cover`,
                authorHandle: authorFromTitle,
                sourcePostUrl: page.finalUrl,
                remoteFullUrl: ogImage,
                remoteThumbUrl: ogImage,
                width: Number(meta["og:video:width"]) || null,
                height: Number(meta["og:video:height"]) || null,
                tags: extractHashtags(meta["og:description"] ?? ""),
              },
            ]
          : [],
      videos: [
        {
          platform: "instagram",
          externalCode: `IG-VID-${shortcode}`,
          title: titleText.slice(0, 110),
          authorHandle: authorFromTitle,
          sourcePostUrl: page.finalUrl,
          remoteVideoUrl: ogVideo,
          remoteThumbUrl: ogImage,
          mimeType: "video/mp4",
          width: Number(meta["og:video:width"]) || null,
          height: Number(meta["og:video:height"]) || null,
          durationSeconds: null,
          tags: extractHashtags(meta["og:description"] ?? ""),
          qualityLabel: "HD",
        },
      ],
    };
  }

  if (ogImage && !/\/reel(s)?\//i.test(inputUrl) && !/instagram_logo|static\.cdninstagram/i.test(ogImage)) {
    return {
      inputUrl,
      resolvedUrl: page.finalUrl,
      platform: "instagram",
      status: "succeeded",
      images: [
        {
          platform: "instagram",
          externalCode: `IG-${shortcode}`,
          title: titleText.slice(0, 90),
          subtitle: `@${authorFromTitle} · Instagram HD`,
          authorHandle: authorFromTitle,
          sourcePostUrl: page.finalUrl,
          remoteFullUrl: ogImage,
          remoteThumbUrl: ogImage,
          width: Number(meta["og:image:width"]) || null,
          height: Number(meta["og:image:height"]) || null,
          tags: extractHashtags(meta["og:description"] ?? ""),
        },
      ],
      videos: [],
    };
  }

  const gateMsg = isChallengeOrCaptchaGate(page.status, page.text, page.finalUrl);
  return {
    inputUrl,
    resolvedUrl: page.finalUrl,
    platform: "instagram",
    status: "failed",
    images: [],
    videos: [],
    errorMessage:
      gateMsg ??
      "Instagram yêu cầu đăng nhập hoặc bài viết ở chế độ riêng tư (hoặc là Reel chưa công khai luồng video). Bạn có thể dán trực tiếp link CDN .mp4/.jpg từ bài viết.",
  };
}

function extractFirstRegexJsonUrl(
  html: string,
  patterns: RegExp[],
  isDev: boolean
): string | null {
  for (const re of patterns) {
    const m = re.exec(html);
    if (m?.[1]) {
      const clean = sanitizeHttpMediaUrl(m[1], isDev);
      if (clean) return clean;
    }
  }
  return null;
}

async function scanFacebookUrl(
  inputUrl: string,
  fetchImpl: typeof fetch,
  opts: BatchSocialScanOptions
): Promise<SingleUrlScanReport> {
  const isDev = Boolean(opts.isDevelopment);
  const directKind = inferDirectMediaKind(inputUrl);
  if (directKind === "image" || directKind === "video") {
    const clean = sanitizeHttpMediaUrl(inputUrl, isDev);
    if (!clean) {
      return {
        inputUrl,
        platform: "facebook",
        status: "failed",
        images: [],
        videos: [],
        errorMessage: "Disallowed or invalid Facebook CDN URL.",
      };
    }
    const code = `FB-${directKind === "video" ? "VID" : "IMG"}-${shortStableHash(clean)}`;
    return {
      inputUrl,
      resolvedUrl: clean,
      platform: "facebook",
      status: "succeeded",
      images:
        directKind === "image"
          ? [
              {
                platform: "facebook",
                externalCode: code,
                title: `Facebook HD Image (${code})`,
                subtitle: "Facebook Direct CDN",
                authorHandle: "facebook",
                sourcePostUrl: clean,
                remoteFullUrl: clean,
                remoteThumbUrl: clean,
                width: null,
                height: null,
                tags: ["facebook"],
              },
            ]
          : [],
      videos:
        directKind === "video"
          ? [
              {
                platform: "facebook",
                externalCode: code,
                title: `Facebook HD Video (${code})`,
                authorHandle: "facebook",
                sourcePostUrl: clean,
                remoteVideoUrl: clean,
                remoteThumbUrl: null,
                mimeType: "video/mp4",
                width: null,
                height: null,
                durationSeconds: null,
                tags: ["facebook"],
                qualityLabel: "Direct CDN",
              },
            ]
          : [],
    };
  }

  const page = await fetchFollowingSafeRedirects(
    inputUrl,
    "facebook",
    fetchImpl,
    isDev,
    {
      // Request clean desktop HTML where Relay video payload & OpenGraph tags are embedded
      "Sec-Fetch-Dest": "document",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Site": "none",
    }
  );

  const meta = extractMetaTags(page.text);
  const idMatch =
    /(?:\/reel\/|\/videos\/|[?&]v=|[?&]fbid=)(\d{6,25})/i.exec(page.finalUrl) ??
    /(?:\/reel\/|\/videos\/|[?&]v=|[?&]fbid=)(\d{6,25})/i.exec(inputUrl);
  const postId = idMatch?.[1] ?? shortStableHash(page.finalUrl);
  const titleText =
    meta["og:title"] ||
    meta["twitter:title"] ||
    meta["og:description"]?.slice(0, 100) ||
    `Facebook Media ${postId}`;
  const tags = extractHashtags(
    `${meta["og:title"] ?? ""} ${meta["og:description"] ?? ""}`
  );

  // 1. Prioritize HD Video URLs over SD Video URLs from Facebook Relay JSON & OpenGraph
  const hdVideoUrl = extractFirstRegexJsonUrl(
    page.text,
    [
      /"browser_native_hd_url"\s*:\s*"([^"]+)"/,
      /"playable_url_quality_hd"\s*:\s*"([^"]+)"/,
      /"hd_src_no_ratelimit"\s*:\s*"([^"]+)"/,
      /"hd_src"\s*:\s*"([^"]+)"/,
    ],
    isDev
  );
  const sdVideoUrl = extractFirstRegexJsonUrl(
    page.text,
    [
      /"browser_native_sd_url"\s*:\s*"([^"]+)"/,
      /"playable_url"\s*:\s*"([^"]+)"/,
      /"sd_src_no_ratelimit"\s*:\s*"([^"]+)"/,
      /"sd_src"\s*:\s*"([^"]+)"/,
    ],
    isDev
  );
  const ogVideoUrl = sanitizeHttpMediaUrl(
    meta["og:video:secure_url"] ?? meta["og:video"] ?? meta["og:video:url"],
    isDev
  );

  const bestVideoUrl = hdVideoUrl ?? ogVideoUrl ?? sdVideoUrl;
  const bestThumbUrl =
    extractFirstRegexJsonUrl(
      page.text,
      [/"preferred_thumbnail"\s*:\s*\{\s*"image"\s*:\s*\{\s*"uri"\s*:\s*"([^"]+)"/],
      isDev
    ) ??
    sanitizeHttpMediaUrl(meta["og:image:secure_url"] ?? meta["og:image"], isDev);

  const durMsMatch = /"playable_duration_in_ms"\s*:\s*(\d+)/.exec(page.text);
  const durationSeconds = durMsMatch?.[1]
    ? Math.round(Number(durMsMatch[1]) / 1000)
    : null;

  if (bestVideoUrl) {
    const width = Number(meta["og:video:width"]) || null;
    const height = Number(meta["og:video:height"]) || null;
    return {
      inputUrl,
      resolvedUrl: page.finalUrl,
      platform: "facebook",
      status: "succeeded",
      images:
        opts.alsoSaveVideoCoversAsModels && bestThumbUrl
          ? [
              {
                platform: "facebook",
                externalCode: `FB-COVER-${postId}`,
                title: titleText.slice(0, 90),
                subtitle: "Facebook Video Cover",
                authorHandle: "facebook",
                sourcePostUrl: page.finalUrl,
                remoteFullUrl: bestThumbUrl,
                remoteThumbUrl: bestThumbUrl,
                width,
                height,
                tags,
              },
            ]
          : [],
      videos: [
        {
          platform: "facebook",
          externalCode: `FB-VID-${postId}`,
          title: titleText.slice(0, 110),
          authorHandle: "facebook",
          sourcePostUrl: page.finalUrl,
          remoteVideoUrl: bestVideoUrl,
          remoteThumbUrl: bestThumbUrl,
          mimeType: "video/mp4",
          width,
          height,
          durationSeconds,
          tags,
          qualityLabel: hdVideoUrl ? "HD Original" : "Standard",
        },
      ],
    };
  }

  // 2. Facebook Photo / Album Post — pick highest-dimension image URI from Relay JSON or OpenGraph
  const imageCandidates: Array<{ url: string; width: number; height: number }> = [];
  const relayImgRe =
    /"(?:viewer_image|largest_image|photo_image|image)"\s*:\s*\{[^{}]*"uri"\s*:\s*"([^"]+)"[^{}]*"width"\s*:\s*(\d+)[^{}]*"height"\s*:\s*(\d+)/g;
  let im: RegExpExecArray | null;
  while ((im = relayImgRe.exec(page.text)) !== null) {
    const clean = sanitizeHttpMediaUrl(im[1], isDev);
    const w = Number.parseInt(im[2], 10) || 0;
    const h = Number.parseInt(im[3], 10) || 0;
    // Skip tiny avatars / icons (< 320px)
    if (clean && Math.max(w, h) >= 320) {
      imageCandidates.push({ url: clean, width: w, height: h });
    }
  }

  imageCandidates.sort((a, b) => b.width * b.height - a.width * a.height);
  const topRelayImg = imageCandidates[0];
  const ogImage = sanitizeHttpMediaUrl(
    meta["og:image:secure_url"] ?? meta["og:image"],
    isDev
  );
  const isVideoRoute = /\/(?:reel|videos|watch)\b/i.test(page.finalUrl);

  if (!isVideoRoute && (topRelayImg || (ogImage && !/fb_icon|rsrc\.php/i.test(ogImage)))) {
    const chosenUrl = topRelayImg?.url ?? ogImage!;
    const w = topRelayImg?.width ?? (Number(meta["og:image:width"]) || null);
    const h = topRelayImg?.height ?? (Number(meta["og:image:height"]) || null);

    return {
      inputUrl,
      resolvedUrl: page.finalUrl,
      platform: "facebook",
      status: "succeeded",
      images: [
        {
          platform: "facebook",
          externalCode: `FB-${postId}`,
          title: titleText.slice(0, 90),
          subtitle: `Facebook HD Photo${w && h ? ` (${w}×${h})` : ""}`,
          authorHandle: "facebook",
          sourcePostUrl: page.finalUrl,
          remoteFullUrl: chosenUrl,
          remoteThumbUrl: chosenUrl,
          width: w,
          height: h,
          tags,
        },
      ],
      videos: [],
    };
  }

  const gateMsg = isChallengeOrCaptchaGate(page.status, page.text, page.finalUrl);
  return {
    inputUrl,
    resolvedUrl: page.finalUrl,
    platform: "facebook",
    status: "failed",
    images: [],
    videos: [],
    errorMessage:
      gateMsg ??
      "Không tìm thấy link ảnh/video công khai từ bài viết Facebook này (bài viết riêng tư hoặc yêu cầu đăng nhập). Bạn có thể dán trực tiếp link CDN fbcdn.net chất lượng cao.",
  };
}

export async function scanSingleSocialUrl(
  inputUrl: string,
  opts: BatchSocialScanOptions = {}
): Promise<SingleUrlScanReport> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const platform = detectSocialPlatform(inputUrl, opts.platformHint);
  if (!platform) {
    return {
      inputUrl,
      platform: null,
      status: "failed",
      images: [],
      videos: [],
      errorMessage:
        "Chỉ hỗ trợ link công khai từ TikTok, Facebook và Instagram (hoặc link CDN gốc từ các nền tảng này).",
    };
  }

  try {
    if (platform === "tiktok") {
      return await scanTikTokUrl(inputUrl, fetchImpl, opts);
    }
    if (platform === "instagram") {
      return await scanInstagramUrl(inputUrl, fetchImpl, opts);
    }
    return await scanFacebookUrl(inputUrl, fetchImpl, opts);
  } catch (err) {
    return {
      inputUrl,
      platform,
      status: "failed",
      images: [],
      videos: [],
      errorMessage:
        err instanceof Error ? err.message : "Failed to scan social media URL.",
    };
  }
}

export async function scanSocialBatchUrls(
  rawInput: string | string[],
  opts: BatchSocialScanOptions = {}
): Promise<BatchSocialScanResult> {
  const urls = parseSocialBatchInput(rawInput, MAX_SOCIAL_BATCH_URLS);
  const reports: SingleUrlScanReport[] = new Array(urls.length);

  let cursor = 0;
  const workerCount = Math.min(SCAN_CONCURRENCY, Math.max(1, urls.length));

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < urls.length) {
        const idx = cursor;
        cursor += 1;
        reports[idx] = await scanSingleSocialUrl(urls[idx], opts);
      }
    })
  );

  const images: ExtractedSocialImage[] = [];
  const videos: ExtractedSocialVideo[] = [];
  const seenImageIds = new Set<string>();
  const seenVideoIds = new Set<string>();
  const byPlatform: Record<SocialPlatform, { images: number; videos: number }> = {
    tiktok: { images: 0, videos: 0 },
    facebook: { images: 0, videos: 0 },
    instagram: { images: 0, videos: 0 },
  };

  let succeededUrls = 0;
  let failedUrls = 0;

  for (const r of reports) {
    if (!r) continue;
    if (r.status === "succeeded") succeededUrls += 1;
    else failedUrls += 1;

    for (const img of r.images) {
      const key = `${img.platform}:${img.externalCode}`;
      if (seenImageIds.has(key)) continue;
      seenImageIds.add(key);
      images.push(img);
      byPlatform[img.platform].images += 1;
    }

    for (const vid of r.videos) {
      const key = `${vid.platform}:${vid.externalCode}`;
      if (seenVideoIds.has(key)) continue;
      seenVideoIds.add(key);
      videos.push(vid);
      byPlatform[vid.platform].videos += 1;
    }
  }

  return {
    reports,
    images,
    videos,
    summary: {
      totalUrls: urls.length,
      succeededUrls,
      failedUrls,
      extractedImages: images.length,
      extractedVideos: videos.length,
      byPlatform,
    },
  };
}

/**
 * Converts extracted social images into remote-only `atlas_assets` records (`atlasKind = "model"`).
 * Strictly stores `storageThumbKey = null` and `storageFullKey = null` — ZERO binary downloads!
 */
export function buildRemoteOnlyAtlasModelRecords(
  images: ExtractedSocialImage[]
): Array<Omit<AtlasAssetRecord, "createdAt">> {
  return images.map((img) => ({
    id: `model:social:${img.platform}:${img.externalCode}`,
    atlasKind: "model",
    externalCode: img.externalCode,
    title: img.title,
    subtitle: img.subtitle,
    category: img.platform,
    subCategory: "social_import",
    genderPresentation: "unspecified",
    hairKey: "",
    hairStyle: "",
    colorKey: "",
    materialKey: "",
    seasonKey: "",
    styleTags: Array.from(new Set([img.platform, ...img.tags])),
    poseAction: "",
    angles: [],
    names: { vi: img.title, en: img.title },
    width: img.width,
    height: img.height,
    expectedBytes: null,
    remoteThumbUrl: img.remoteThumbUrl,
    remoteFullUrl: img.remoteFullUrl,
    storageThumbKey: null,
    storageFullKey: null,
    mirrorStatus: "remote_only",
    sourceName: img.platform,
    license: `Social Reference (${img.platform.toUpperCase()})`,
    sourceUrl: img.sourcePostUrl,
    rawMetadata: {
      importedFrom: img.platform,
      authorHandle: img.authorHandle,
      remoteOnly: true,
    },
  }));
}

/**
 * Converts extracted social videos into remote-only `social_videos` records.
 * Strictly stores remote URLs only — ZERO binary downloads!
 */
export function buildRemoteOnlySocialVideoRecords(
  userId: string,
  videos: ExtractedSocialVideo[]
): Array<Omit<SocialVideoRecord, "createdAt">> {
  return videos.map((vid) => ({
    id: `socvid:${vid.platform}:${vid.externalCode}`,
    userId,
    platform: vid.platform,
    externalCode: vid.externalCode,
    title: vid.title,
    authorHandle: vid.authorHandle,
    sourcePostUrl: vid.sourcePostUrl,
    remoteVideoUrl: vid.remoteVideoUrl,
    remoteThumbUrl: vid.remoteThumbUrl,
    mimeType: vid.mimeType || "video/mp4",
    width: vid.width,
    height: vid.height,
    durationSeconds: vid.durationSeconds,
    tags: Array.from(new Set([vid.platform, ...vid.tags])),
    rawMetadata: {
      qualityLabel: vid.qualityLabel,
      remoteOnly: true,
    },
  }));
}

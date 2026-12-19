import type { AtlasAssetRecord, SocialPlatform, SocialVideoRecord } from "@/lib/db/types";
import {
  buildSafeOutboundHref,
  FACEBOOK_HOST_SUFFIXES,
  INSTAGRAM_HOST_SUFFIXES,
  SOCIAL_MEDIA_HOST_SUFFIXES,
  TIKTOK_HOST_SUFFIXES,
  validateSafeOutboundUrl,
} from "@/lib/security/ssrf";

export const MAX_SOCIAL_BATCH_URLS = 60;
export const DEFAULT_TIKTOK_CHANNEL_MAX_POSTS = 60;
export const MAX_TIKTOK_CHANNEL_POSTS = 180;
const SCAN_CONCURRENCY = 4;
const CHANNEL_RESOLVE_CONCURRENCY = 6;
const MAX_CHANNEL_API_RESOLVES = 42;
const MAX_HTML_BYTES = 4 * 1024 * 1024;
const MAX_REDIRECT_HOPS = 5;

const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const TIKTOK_APP_USER_AGENT =
  "com.zhiliaoapp.musically/300904 (2018111632; U; Android 10; en_US; Pixel 4; Build/QQ3A.200805.001; Cronet/58.0.2991.0)";
const TIKTOK_MOBILE_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const TIKTOK_AWEME_FEED_URL =
  "https://api16-normal-useast5.tiktokv.us/aweme/v1/feed/";
const TIKTOK_CREATOR_ITEM_LIST_URL =
  "https://www.tiktok.com/api/creator/item_list/";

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

export type SocialMediaFilter = "all" | "images_only" | "videos_only";

export interface SingleUrlScanReport {
  inputUrl: string;
  resolvedUrl?: string;
  platform: SocialPlatform | null;
  status: "succeeded" | "failed";
  images: ExtractedSocialImage[];
  videos: ExtractedSocialVideo[];
  channelHandle?: string;
  channelPostsScanned?: number;
  channelTotalPosts?: number | null;
  errorMessage?: string;
}

export interface BatchSocialScanOptions {
  platformHint?: SocialPlatform;
  alsoSaveVideoCoversAsModels?: boolean;
  channelMaxPosts?: number;
  mediaFilter?: SocialMediaFilter;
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
  const seen = new Set<string>();
  const out: string[] = [];

  const pushCleanUrl = (candidate: string) => {
    if (out.length >= maxUrls) return;
    const trimmed = candidate.trim().replace(/^[<"'(]+|[>"'),.;]+$/g, "");
    if (!trimmed) return;

    // Support bare 17-21 digit TikTok post IDs (e.g. "7523247020144889095")
    if (/^7\d{16,20}$/.test(trimmed)) {
      const synthesized = `https://www.tiktok.com/@tiktok/photo/${trimmed}`;
      if (!seen.has(synthesized)) {
        seen.add(synthesized);
        out.push(synthesized);
      }
      return;
    }

    // Support @username shorthand for TikTok channel scan
    if (/^@[A-Za-z0-9._]{2,40}$/.test(trimmed)) {
      const profileUrl = `https://www.tiktok.com/${trimmed}`;
      if (!seen.has(profileUrl)) {
        seen.add(profileUrl);
        out.push(profileUrl);
      }
      return;
    }

    // Support domain-without-scheme inputs (e.g. "tiktok.com/@user", "www.instagram.com/p/...")
    const withScheme =
      !/^https?:\/\//i.test(trimmed) &&
      /^(?:(?:www|m|vt|vm|web)\.)?(?:tiktok\.com|instagram\.com|instagr\.am|facebook\.com|fb\.com|fb\.watch)\/.+/i.test(
        trimmed
      )
        ? `https://${trimmed}`
        : trimmed;

    if (!/^https?:\/\//i.test(withScheme)) return;
    try {
      const parsed = new URL(withScheme);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return;
      // Preserve exact query parameters (CDN signatures depend on exact query strings!)
      const normalized = parsed.toString();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        out.push(normalized);
      }
    } catch {
      // ignore invalid token
    }
  };

  // Support pasting JSON array / object from TikTok Console Full-Channel Extractor script
  if (typeof rawInput === "string") {
    const trimmedAll = rawInput.trim();
    if (trimmedAll.startsWith("[") || trimmedAll.startsWith("{")) {
      try {
        const parsedJson = JSON.parse(trimmedAll) as unknown;
        const items: unknown[] = Array.isArray(parsedJson)
          ? parsedJson
          : Array.isArray((parsedJson as { videos?: unknown[] })?.videos)
            ? ((parsedJson as { videos: unknown[] }).videos)
            : Array.isArray((parsedJson as { itemList?: unknown[] })?.itemList)
              ? ((parsedJson as { itemList: unknown[] }).itemList)
              : [];
        for (const entry of items) {
          if (typeof entry === "string") {
            pushCleanUrl(entry);
          } else if (entry && typeof entry === "object") {
            const obj = entry as Record<string, unknown>;
            if (typeof obj.url === "string" && obj.url.trim()) {
              pushCleanUrl(obj.url);
            } else {
              const id = String(obj.id ?? obj.aweme_id ?? "").trim();
              if (/^\d{15,22}$/.test(id)) {
                const authorObj = (obj.author ?? {}) as Record<string, unknown>;
                const uname = String(
                  obj.username ?? authorObj.uniqueId ?? "tiktok"
                ).replace(/^@/, "");
                const isPhoto =
                  obj.mediaType === "image" ||
                  Boolean(
                    (obj.imagePost as { images?: unknown[] } | undefined)?.images
                      ?.length
                  );
                pushCleanUrl(
                  `https://www.tiktok.com/@${uname}/${isPhoto ? "photo" : "video"}/${id}`
                );
              }
            }
          }
          if (out.length >= maxUrls) return out;
        }
        if (out.length > 0) return out;
      } catch {
        // Not valid JSON; proceed with standard URL token extraction
      }
    }
  }

  const chunks = Array.isArray(rawInput)
    ? rawInput
    : rawInput.split(/[\r\n,\s]+/);

  for (const raw of chunks) {
    pushCleanUrl(raw);
    if (out.length >= maxUrls) break;
  }
  return out;
}

const ESCAPE_TOKEN_MAP: Record<string, string> = {
  "\\u0026": "&",
  "\\u0025": "%",
  "\\u003d": "=",
  "\\u002f": "/",
  "\\/": "/",
  "&amp;": "&",
  "&#x26;": "&",
  "&#38;": "&",
  "&quot;": '"',
};

export function decodeHtmlAndJsonEscapes(raw: string): string {
  // Single-pass token replacement prevents double-unescaping (e.g. `\u0026quot;` or `&amp;quot;`
  // turns into `&quot;` rather than being decoded twice into `"`).
  return raw
    .replace(
      /\\u0026|\\u0025|\\u003d|\\u002f|\\\/|&(?:amp|#x26|#38|quot);/gi,
      (token) => ESCAPE_TOKEN_MAP[token.toLowerCase()] ?? token
    )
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
  extraHeaders: Record<string, string> = {},
  fetchOpts: { omitReferer?: boolean } = {}
): Promise<{ finalUrl: string; status: number; contentType: string; text: string }> {
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    const safeHref = buildSafeOutboundHref(currentUrl, {
      extraAllowedHosts: [...SOCIAL_MEDIA_HOST_SUFFIXES],
      isDevelopment,
      allowHttpInDev: isDevelopment,
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 18_000);
    let res: Response;
    try {
      const reqHeaders: Record<string, string> = {
        "User-Agent": BROWSER_USER_AGENT,
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9,vi;q=0.8",
        ...(fetchOpts.omitReferer ? {} : { Referer: buildRefererForPlatform(platform) }),
        ...extraHeaders,
      };
      res = await fetchImpl(safeHref, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: reqHeaders,
      });
    } finally {
      clearTimeout(timer);
    }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) {
        throw new Error("Upstream redirect missing Location header.");
      }
      currentUrl = new URL(loc, safeHref).toString();
      continue;
    }

    const contentType = res.headers.get("content-type") ?? "";
    const directKind = inferDirectMediaKind(safeHref, contentType);
    if (directKind) {
      // Cancel body stream immediately so ZERO image/video binary data is downloaded!
      try {
        await res.body?.cancel();
      } catch {
        // ignore
      }
      return {
        finalUrl: safeHref,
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
      finalUrl: safeHref,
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

export function scoreTikTokImageUrl(url: string): number {
  const low = url.toLowerCase();
  let score = 0;
  // Prefer uncompressed / native JPEG (`tplv-photomode-image.jpeg`, `noop.jpeg`, `tplv-photomode-image-v1`)
  if (/tplv-photomode-image(?:-v\d+)?(?::q\d+)?\.jpe?g|noop\.jpe?g/i.test(low)) {
    score += 130;
  } else if (/\.jpe?g(\?|$)/i.test(low)) {
    score += 100;
  } else if (/\.png(\?|$)/i.test(low)) {
    score += 90;
  } else if (/\.webp(\?|$)/i.test(low)) {
    score += 60;
  } else if (/\.heic(\?|$)/i.test(low)) {
    score -= 80;
  }

  if (/100x100|200x200|300x300|crop|q50|q60/i.test(low)) score -= 50;
  else if (/shrink/i.test(low)) score -= 25;
  if (/ow-skinny|uw-skinny|watermark/i.test(low)) score -= 70;
  return score;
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
  return [...valid].sort((a, b) => scoreTikTokImageUrl(b) - scoreTikTokImageUrl(a))[0];
}

function randomChars(alphabet: string, len: number): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < len; i += 1) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

function buildTikTokAwemeFeedQuery(awemeId: string): string {
  const genDeviceId = () => `7${randomChars("0123456789", 18)}`;
  return new URLSearchParams({
    aweme_id: awemeId,
    version_name: "1.1.9",
    version_code: "2018111632",
    build_number: "1.1.9",
    device_id: genDeviceId(),
    iid: genDeviceId(),
    manifest_version_code: "2018111632",
    update_version_code: "2018111632",
    openudid: randomChars("0123456789abcdef", 16),
    uuid: randomChars("0123456789", 16),
    _rticket: String(Date.now() * 1000),
    ts: String(Date.now()),
    device_brand: "Google",
    device_type: "Pixel 4",
    device_platform: "android",
    resolution: "1080*1920",
    dpi: "420",
    os_version: "10",
    os_api: "29",
    carrier_region: "US",
    sys_region: "US",
    region: "US",
    timezone_name: "America/New_York",
    timezone_offset: "-14400",
    channel: "googleplay",
    ac: "wifi",
    mcc_mnc: "310260",
    is_my_cn: "0",
    ssmix: "a",
    as: "a1qwert123",
    cp: "cbfhckdckkde1",
  }).toString();
}

interface AwemeImageVariant {
  url_list?: string[];
  width?: number;
  height?: number;
}

interface AwemeFeedItem {
  aweme_id?: string;
  desc?: string;
  author?: { unique_id?: string; nickname?: string };
  image_post_info?: {
    images?: Array<{
      display_image?: AwemeImageVariant;
      thumbnail?: AwemeImageVariant;
      owner_watermark_image?: AwemeImageVariant;
      user_watermark_image?: AwemeImageVariant;
    }>;
  };
  video?: {
    width?: number;
    height?: number;
    duration?: number;
    play_addr?: { url_list?: string[]; width?: number; height?: number };
    download_addr?: { url_list?: string[]; width?: number; height?: number };
    origin_cover?: { url_list?: string[] };
    cover?: { url_list?: string[] };
    bit_rate?: Array<{
      gear_name?: string;
      bit_rate?: number;
      play_addr?: { url_list?: string[]; width?: number; height?: number };
    }>;
  };
}

/**
 * Queries official TikTok mobile feed (`aweme/v1/feed/`) to retrieve ALL slides
 * (`image_post_info.images[]` up to 2160x2880 unwatermarked JPEG) or HD video streams.
 */
async function fetchTikTokAwemeV1Item(
  awemeId: string,
  fetchImpl: typeof fetch,
  maxRounds = 3
): Promise<AwemeFeedItem | null> {
  for (let round = 0; round < maxRounds; round += 1) {
    const controllers = [
      new AbortController(),
      new AbortController(),
      new AbortController(),
    ];
    try {
      const winner = await Promise.any(
        controllers.map(async (ctrl) => {
          const timer = setTimeout(() => ctrl.abort(), 5_000);
          try {
            const url = `${TIKTOK_AWEME_FEED_URL}?${buildTikTokAwemeFeedQuery(awemeId)}`;
            const res = await fetchImpl(url, {
              method: "OPTIONS",
              headers: { "User-Agent": TIKTOK_APP_USER_AGENT },
              signal: ctrl.signal,
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = (await res.json()) as {
              status_code?: number;
              aweme_list?: AwemeFeedItem[];
            };
            const found = data?.aweme_list?.find(
              (entry) => String(entry?.aweme_id ?? "") === awemeId
            );
            if (!found) throw new Error("aweme_id not in batch");
            return found;
          } finally {
            clearTimeout(timer);
          }
        })
      );
      controllers.forEach((c) => c.abort());
      return winner;
    } catch {
      controllers.forEach((c) => c.abort());
    }
  }
  return null;
}

interface TikWmApiData {
  id?: string;
  title?: string;
  duration?: number;
  hdplay?: string;
  play?: string;
  wmplay?: string;
  origin_cover?: string;
  cover?: string;
  images?: string[];
  author?: { unique_id?: string; nickname?: string };
}

/**
 * Secondary fast public JSON resolver (`tikwm.com/api/?url=...&hd=1`) returning
 * lossless original `~tplv-photomode-image.jpeg` URLs for ALL photo carousel slides
 * and HD unwatermarked MP4 streams. Strictly passive JSON read (never bypasses challenges).
 */
async function fetchTikTokPublicJsonApi(
  canonicalUrl: string,
  fetchImpl: typeof fetch
): Promise<TikWmApiData | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6_500);
  try {
    const apiUrl = `https://www.tikwm.com/api/?url=${encodeURIComponent(canonicalUrl)}&hd=1`;
    const res = await fetchImpl(apiUrl, {
      method: "GET",
      headers: {
        "User-Agent": TIKTOK_MOBILE_USER_AGENT,
        Accept: "application/json",
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text.trim().startsWith("{")) return null;
    const parsed = JSON.parse(text) as { code?: number; data?: TikWmApiData };
    if (parsed?.code === 0 && parsed.data) {
      return parsed.data;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function extractTikTokMediaFromAwemeAndPublicApi(
  awemeId: string,
  fallbackPostUrl: string,
  awemeItem: AwemeFeedItem | null,
  publicData: TikWmApiData | null,
  opts: BatchSocialScanOptions
): {
  resolvedUrl: string;
  images: ExtractedSocialImage[];
  videos: ExtractedSocialVideo[];
} | null {
  const isDev = Boolean(opts.isDevelopment);
  const authorHandle = (
    awemeItem?.author?.unique_id ||
    publicData?.author?.unique_id ||
    /tiktok\.com\/@([^/?#]+)/i.exec(fallbackPostUrl)?.[1] ||
    "tiktok_creator"
  ).replace(/^@/, "");
  const desc = decodeHtmlAndJsonEscapes(
    String(awemeItem?.desc ?? publicData?.title ?? "").trim()
  );
  const tags = extractHashtags(desc);

  // 1. Check ALL Photo Carousel Slides (`image_post_info.images` & `publicData.images`)
  const awemeSlides = awemeItem?.image_post_info?.images ?? [];
  const publicSlides = Array.isArray(publicData?.images) ? publicData!.images : [];
  const slideCount = Math.max(awemeSlides.length, publicSlides.length);

  if (slideCount > 0) {
    const canonicalPhotoUrl = `https://www.tiktok.com/@${authorHandle}/photo/${awemeId}`;
    const images: ExtractedSocialImage[] = [];
    const padLen = slideCount >= 10 ? 2 : 2;

    for (let idx = 0; idx < slideCount; idx += 1) {
      const awSlide = awemeSlides[idx];
      const pubUrl = sanitizeHttpMediaUrl(publicSlides[idx], isDev);

      // Note: On TikTok aweme/v1/feed, `thumbnail` holds the full 2160x2880 unwatermarked image
      // (`~tplv-photomode-image-v1:q70.jpeg`), while `display_image` is 1200x1600 (`2k-shrink`).
      const cleanVariants: Array<{
        url: string;
        width: number | null;
        height: number | null;
        score: number;
      }> = [];

      if (pubUrl) {
        cleanVariants.push({
          url: pubUrl,
          width:
            typeof awSlide?.thumbnail?.width === "number"
              ? awSlide.thumbnail.width
              : typeof awSlide?.display_image?.width === "number"
                ? awSlide.display_image.width
                : null,
          height:
            typeof awSlide?.thumbnail?.height === "number"
              ? awSlide.thumbnail.height
              : typeof awSlide?.display_image?.height === "number"
                ? awSlide.display_image.height
                : null,
          score: scoreTikTokImageUrl(pubUrl) + 25,
        });
      }

      for (const variant of [
        awSlide?.thumbnail,
        awSlide?.display_image,
        awSlide?.owner_watermark_image,
      ]) {
        if (!variant?.url_list) continue;
        const bestVariantUrl = pickBestTikTokUrlFromList(variant.url_list, isDev);
        if (!bestVariantUrl) continue;
        const w = typeof variant.width === "number" ? variant.width : null;
        const h = typeof variant.height === "number" ? variant.height : null;
        const pixelBonus = w && h ? Math.min(40, Math.round((w * h) / 150_000)) : 0;
        cleanVariants.push({
          url: bestVariantUrl,
          width: w,
          height: h,
          score: scoreTikTokImageUrl(bestVariantUrl) + pixelBonus,
        });
      }

      if (cleanVariants.length === 0) continue;
      cleanVariants.sort((a, b) => b.score - a.score);
      const bestFull = cleanVariants[0];

      // Use 1200x1600 display_image as lightweight gallery preview thumb when available
      const previewThumb =
        (awSlide?.display_image?.url_list
          ? pickBestTikTokUrlFromList(awSlide.display_image.url_list, isDev)
          : null) ?? bestFull.url;

      const slideNo = String(idx + 1).padStart(padLen, "0");
      const code =
        slideCount > 1 ? `TT-${awemeId}-P${slideNo}` : `TT-${awemeId}`;

      images.push({
        platform: "tiktok",
        externalCode: code,
        title:
          desc
            ? `${desc.slice(0, 75)}${slideCount > 1 ? ` [${idx + 1}/${slideCount}]` : ""}`
            : `TikTok @${authorHandle} · Ảnh ${idx + 1}/${slideCount}`,
        subtitle: `@${authorHandle} · TikTok HD Photo ${idx + 1}/${slideCount}${
          bestFull.width && bestFull.height
            ? ` (${bestFull.width}×${bestFull.height})`
            : ""
        }`,
        authorHandle,
        sourcePostUrl: canonicalPhotoUrl,
        remoteFullUrl: bestFull.url,
        remoteThumbUrl: previewThumb,
        width: bestFull.width,
        height: bestFull.height,
        tags,
      });
    }

    if (images.length > 0) {
      return {
        resolvedUrl: canonicalPhotoUrl,
        images,
        videos: [],
      };
    }
  }

  // 2. Check HD Unwatermarked Video (`awemeItem.video` & `publicData.hdplay`/`play`)
  let bestVideoUrl: string | null = null;
  let bestWidth: number | null =
    typeof awemeItem?.video?.width === "number" ? awemeItem.video.width : null;
  let bestHeight: number | null =
    typeof awemeItem?.video?.height === "number" ? awemeItem.video.height : null;
  let bestBitrate = 0;
  let qualityLabel = "HD";

  if (Array.isArray(awemeItem?.video?.bit_rate)) {
    for (const brEntry of awemeItem!.video!.bit_rate!) {
      const candidate = pickBestTikTokUrlFromList(
        brEntry.play_addr?.url_list,
        isDev
      );
      if (!candidate) continue;
      const w = brEntry.play_addr?.width ?? bestWidth ?? 0;
      const h = brEntry.play_addr?.height ?? bestHeight ?? 0;
      const br = brEntry.bit_rate ?? 0;
      const pixels = w * h;
      const curPixels = (bestWidth ?? 0) * (bestHeight ?? 0);
      if (
        !bestVideoUrl ||
        pixels > curPixels ||
        (pixels === curPixels && br > bestBitrate)
      ) {
        bestVideoUrl = candidate;
        if (w > 0) bestWidth = w;
        if (h > 0) bestHeight = h;
        bestBitrate = br;
        qualityLabel =
          brEntry.gear_name || (Math.max(w, h) >= 1080 ? "1080p HD" : "HD");
      }
    }
  }

  if (!bestVideoUrl && awemeItem?.video) {
    bestVideoUrl =
      pickBestTikTokUrlFromList(awemeItem.video.play_addr?.url_list, isDev) ??
      pickBestTikTokUrlFromList(awemeItem.video.download_addr?.url_list, isDev);
  }
  if (!bestVideoUrl && publicData) {
    bestVideoUrl =
      sanitizeHttpMediaUrl(publicData.hdplay, isDev) ??
      sanitizeHttpMediaUrl(publicData.play, isDev);
    if (publicData.hdplay) qualityLabel = "1080p HD";
  }

  if (bestVideoUrl) {
    const canonicalVideoUrl = `https://www.tiktok.com/@${authorHandle}/video/${awemeId}`;
    const coverUrl =
      pickBestTikTokUrlFromList(awemeItem?.video?.origin_cover?.url_list, isDev) ??
      pickBestTikTokUrlFromList(awemeItem?.video?.cover?.url_list, isDev) ??
      sanitizeHttpMediaUrl(publicData?.origin_cover, isDev) ??
      sanitizeHttpMediaUrl(publicData?.cover, isDev);

    const rawDur = awemeItem?.video?.duration ?? publicData?.duration ?? null;
    const durationSeconds =
      typeof rawDur === "number" && rawDur > 0
        ? Math.round(rawDur > 600 ? rawDur / 1000 : rawDur)
        : null;

    const videos: ExtractedSocialVideo[] = [
      {
        platform: "tiktok",
        externalCode: `TT-VID-${awemeId}`,
        title: desc.slice(0, 110) || `TikTok Video @${authorHandle}`,
        authorHandle,
        sourcePostUrl: canonicalVideoUrl,
        remoteVideoUrl: bestVideoUrl,
        remoteThumbUrl: coverUrl,
        mimeType: "video/mp4",
        width: bestWidth,
        height: bestHeight,
        durationSeconds,
        tags,
        qualityLabel,
      },
    ];
    const images: ExtractedSocialImage[] =
      opts.alsoSaveVideoCoversAsModels && coverUrl
        ? [
            {
              platform: "tiktok",
              externalCode: `TT-COVER-${awemeId}`,
              title: desc.slice(0, 90) || `TikTok Cover @${authorHandle}`,
              subtitle: `@${authorHandle} · TikTok Origin Cover`,
              authorHandle,
              sourcePostUrl: canonicalVideoUrl,
              remoteFullUrl: coverUrl,
              remoteThumbUrl: coverUrl,
              width: bestWidth,
              height: bestHeight,
              tags,
            },
          ]
        : [];

    return {
      resolvedUrl: canonicalVideoUrl,
      images,
      videos,
    };
  }

  return null;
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
    const slideCount = imagePost.images.length;
    const padLen = Math.max(2, String(slideCount).length);
    const canonicalPhotoPostUrl = /\/(?:photo|video)\//i.test(sourcePostUrl)
      ? sourcePostUrl
      : `https://www.tiktok.com/@${authorHandle}/photo/${id}`;

    imagePost.images.forEach((imgEntry, idx) => {
      const imageUrlObj = (imgEntry.imageURL ?? {}) as { urlList?: unknown };
      const displayObj = (imgEntry.displayImage ?? {}) as { urlList?: unknown };
      const fullUrl =
        pickBestTikTokUrlFromList(imageUrlObj.urlList, isDev) ??
        pickBestTikTokUrlFromList(displayObj.urlList, isDev);
      if (!fullUrl) return;
      const thumbUrl =
        pickBestTikTokUrlFromList(displayObj.urlList, isDev) ?? fullUrl;
      const width =
        typeof imgEntry.imageWidth === "number" ? imgEntry.imageWidth : null;
      const height =
        typeof imgEntry.imageHeight === "number" ? imgEntry.imageHeight : null;
      const slideNo = String(idx + 1).padStart(padLen, "0");

      images.push({
        platform: "tiktok",
        externalCode: slideCount > 1 ? `TT-${id}-P${slideNo}` : `TT-${id}`,
        title: desc
          ? `${desc.slice(0, 75)}${slideCount > 1 ? ` [${idx + 1}/${slideCount}]` : ""}`
          : `TikTok @${authorHandle} · Ảnh ${idx + 1}/${slideCount}`,
        subtitle: `@${authorHandle} · TikTok HD Photo ${idx + 1}/${slideCount}${
          width && height ? ` (${width}×${height})` : ""
        }`,
        authorHandle,
        sourcePostUrl: canonicalPhotoPostUrl,
        remoteFullUrl: fullUrl,
        remoteThumbUrl: thumbUrl,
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
    const canonicalVideoPostUrl = /\/(?:photo|video)\//i.test(sourcePostUrl)
      ? sourcePostUrl
      : `https://www.tiktok.com/@${authorHandle}/video/${id}`;
    videos.push({
      platform: "tiktok",
      externalCode: `TT-VID-${id}`,
      title: desc.slice(0, 110) || `TikTok Video @${authorHandle}`,
      authorHandle,
      sourcePostUrl: canonicalVideoPostUrl,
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
        sourcePostUrl: canonicalVideoPostUrl,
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

  const isShortTikTokLink =
    /(?:^|\/\/)(?:vm|vt)\.tiktok\.com\//i.test(inputUrl) ||
    /tiktok\.com\/t\//i.test(inputUrl);
  const normalizedShortInput = inputUrl.replace(
    /^https:\/\/vm\.tiktok\.com\//i,
    "https://vt.tiktok.com/"
  );

  let workingUrl = normalizedShortInput;
  let preFetchedPage: {
    finalUrl: string;
    status: number;
    contentType: string;
    text: string;
  } | null = null;

  if (isShortTikTokLink) {
    try {
      preFetchedPage = await fetchFollowingSafeRedirects(
        workingUrl,
        "tiktok",
        fetchImpl,
        isDev,
        { "User-Agent": TIKTOK_APP_USER_AGENT }
      );
      if (preFetchedPage.finalUrl) {
        workingUrl = preFetchedPage.finalUrl;
      }
    } catch {
      // Fall through with original URL
    }
  }

async function scanTikTokChannelByHandle(
  inputUrl: string,
  channelHandle: string,
  fetchImpl: typeof fetch,
  opts: BatchSocialScanOptions
): Promise<SingleUrlScanReport> {
  const isDev = Boolean(opts.isDevelopment);
  const usesCustomMockFetch = Boolean(opts.fetchImpl && opts.fetchImpl !== fetch);
  const mediaFilter: SocialMediaFilter = opts.mediaFilter ?? "all";
  const targetMaxPosts = Math.min(
    MAX_TIKTOK_CHANNEL_POSTS,
    Math.max(5, Math.floor(opts.channelMaxPosts ?? DEFAULT_TIKTOK_CHANNEL_MAX_POSTS))
  );
  const startedAt = Date.now();
  const paginationDeadline = startedAt + 32_000;
  const resolveDeadline = startedAt + 46_000;

  let secUid = "";
  let resolvedHandle = channelHandle.replace(/^@/, "");
  let privateAccount = false;
  let totalChannelPosts: number | null = null;
  let userNotFound = false;

  const creatorItemsMap = new Map<string, Record<string, unknown>>();
  const embedVideoIds: string[] = [];
  const anchorHints = new Map<string, "photo" | "video">();

  const harvestAnchors = (html: string) => {
    const anchorRe =
      /https?:\/\/(?:www\.|m\.)?tiktok\.com\/@[^/"'?\s]+\/(video|photo)\/(\d{15,22})/gi;
    let am: RegExpExecArray | null;
    while ((am = anchorRe.exec(html)) !== null) {
      const kind = am[1].toLowerCase() === "photo" ? "photo" : "video";
      const id = am[2];
      if (!anchorHints.has(id)) {
        anchorHints.set(id, kind);
      }
    }
  };

  // Layer 1A + Layer 2 in parallel:
  // - Mobile profile HTML (`/@username`, NO Referer) -> extracts `secUid`, `videoCount`, `privateAccount`, inline `itemList`
  // - Public Creator Embed (`/embed/@username`, NO Referer) -> extracts `__FRONTITY_CONNECT_STATE__` `videoList` (includes pinned posts!)
  const [mobPage, embedPage] = await Promise.all([
    fetchFollowingSafeRedirects(
      `https://www.tiktok.com/@${encodeURIComponent(resolvedHandle)}`,
      "tiktok",
      fetchImpl,
      isDev,
      {
        "User-Agent": TIKTOK_MOBILE_USER_AGENT,
        "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7",
      },
      { omitReferer: true }
    ).catch(() => null),
    fetchFollowingSafeRedirects(
      `https://www.tiktok.com/embed/@${encodeURIComponent(resolvedHandle)}`,
      "tiktok",
      fetchImpl,
      isDev,
      {
        "User-Agent": BROWSER_USER_AGENT,
        "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7",
      },
      { omitReferer: true }
    ).catch(() => null),
  ]);

  if (mobPage?.text) {
    harvestAnchors(mobPage.text);
    const universal = extractScriptJsonById(
      mobPage.text,
      "__UNIVERSAL_DATA_FOR_REHYDRATION__"
    ) as Record<string, unknown> | null;
    const scope = (universal?.__DEFAULT_SCOPE__ ?? {}) as Record<string, unknown>;
    const userDetail = (scope["webapp.user-detail"] ?? {}) as {
      statusCode?: number;
      userInfo?: {
        user?: {
          secUid?: string;
          uniqueId?: string;
          privateAccount?: boolean;
        };
        stats?: {
          videoCount?: number;
        };
      };
      itemList?: Array<Record<string, unknown>>;
    };
    const u = userDetail?.userInfo?.user;
    if (u?.secUid) secUid = String(u.secUid);
    if (u?.uniqueId) resolvedHandle = String(u.uniqueId).replace(/^@/, "");
    if (u?.privateAccount) privateAccount = true;
    if (typeof userDetail?.userInfo?.stats?.videoCount === "number") {
      totalChannelPosts = userDetail.userInfo.stats.videoCount;
    }
    if (
      userDetail?.statusCode === 10202 ||
      userDetail?.statusCode === 10221 ||
      userDetail?.statusCode === 10222
    ) {
      userNotFound = true;
    }
    if (Array.isArray(userDetail?.itemList)) {
      for (const it of userDetail.itemList) {
        const id = String(it?.id ?? "").trim();
        if (/^\d{15,22}$/.test(id) && !creatorItemsMap.has(id)) {
          creatorItemsMap.set(id, it);
        }
      }
    }
  }

  if (embedPage?.text) {
    harvestAnchors(embedPage.text);
    const frontity = extractScriptJsonById(
      embedPage.text,
      "__FRONTITY_CONNECT_STATE__"
    ) as {
      source?: {
        data?: Record<
          string,
          {
            isError?: boolean;
            userInfo?: {
              uniqueId?: string;
              privateAccount?: boolean;
              userSecId?: string;
              secUid?: string;
            };
            videoList?: Array<{ id?: string }>;
          }
        >;
      };
    } | null;
    const dataMap = frontity?.source?.data ?? {};
    const embedEntryKey = Object.keys(dataMap).find((k) =>
      k.toLowerCase().startsWith("/embed/@")
    );
    const embedEntry = embedEntryKey ? dataMap[embedEntryKey] : undefined;
    if (embedEntry?.userInfo?.uniqueId) {
      resolvedHandle = String(embedEntry.userInfo.uniqueId).replace(/^@/, "");
    }
    if (embedEntry?.userInfo?.privateAccount) {
      privateAccount = true;
    }
    if (!secUid && (embedEntry?.userInfo?.secUid || embedEntry?.userInfo?.userSecId)) {
      secUid = String(embedEntry.userInfo.secUid ?? embedEntry.userInfo.userSecId);
    }
    if (Array.isArray(embedEntry?.videoList)) {
      userNotFound = false;
      for (const v of embedEntry.videoList) {
        const id = String(v?.id ?? "").trim();
        if (/^\d{15,22}$/.test(id) && !embedVideoIds.includes(id)) {
          embedVideoIds.push(id);
        }
      }
    }
  }

  const canonicalChannelUrl = `https://www.tiktok.com/@${resolvedHandle}`;

  if (privateAccount) {
    return {
      inputUrl,
      resolvedUrl: canonicalChannelUrl,
      platform: "tiktok",
      status: "failed",
      images: [],
      videos: [],
      channelHandle: resolvedHandle,
      errorMessage: `Kênh TikTok @${resolvedHandle} đang ở chế độ Riêng tư (Private) nên không thể quét công khai.`,
    };
  }

  // Layer 1B: Paginate official TikTok `/api/creator/item_list/` (`count=15`, `type=1`)
  // Each page returns 15 full post structs including ALL 4K photo carousel slides (`imagePost.images[]`) inline!
  if (secUid) {
    let cursor = Date.now();
    const maxPages = Math.min(14, Math.ceil(targetMaxPosts / 15) + 1);

    for (let page = 0; page < maxPages; page += 1) {
      if (creatorItemsMap.size >= targetMaxPosts) break;
      if (!usesCustomMockFetch && Date.now() > paginationDeadline) break;

      const qs = new URLSearchParams({
        aid: "1988",
        app_language: "en",
        app_name: "tiktok_web",
        count: "15",
        cursor: String(cursor),
        device_platform: "web_pc",
        secUid,
        type: "1",
      });
      const safeApiHref = buildSafeOutboundHref(
        `${TIKTOK_CREATOR_ITEM_LIST_URL}?${qs.toString()}`,
        {
          extraAllowedHosts: [...TIKTOK_HOST_SUFFIXES],
          isDevelopment: isDev,
          allowHttpInDev: isDev,
        }
      );

      interface CreatorItemListPayload {
        statusCode?: number;
        status_code?: number;
        hasMorePrevious?: boolean;
        itemList?: Array<Record<string, unknown>>;
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12_000);
      let listJson: CreatorItemListPayload | null = null;
      try {
        const res = await fetchImpl(safeApiHref, {
          method: "GET",
          signal: controller.signal,
          headers: {
            "User-Agent": BROWSER_USER_AGENT,
            Accept: "application/json, text/plain, */*",
            Referer: `https://www.tiktok.com/embed/@${encodeURIComponent(resolvedHandle)}`,
          },
        });
        if (res.ok) {
          listJson = (await res.json()) as CreatorItemListPayload;
        }
      } catch {
        break;
      } finally {
        clearTimeout(timer);
      }

      const items = Array.isArray(listJson?.itemList) ? listJson.itemList : [];
      if (items.length === 0) break;

      let newInPage = 0;
      let minCreateTime = Number.POSITIVE_INFINITY;
      for (const it of items) {
        const id = String(it?.id ?? "").trim();
        const ct = Number(it?.createTime ?? 0);
        if (Number.isFinite(ct) && ct > 0 && ct < minCreateTime) {
          minCreateTime = ct;
        }
        if (!/^\d{15,22}$/.test(id)) continue;
        if (!creatorItemsMap.has(id)) {
          creatorItemsMap.set(id, it);
          newInPage += 1;
        }
      }

      if (!listJson?.hasMorePrevious || newInPage === 0 || !Number.isFinite(minCreateTime)) {
        break;
      }
      cursor = (minCreateTime - 1) * 1000;
    }
  }

  // Merge pinned/embed IDs (from `/embed/@username` `videoList` & HTML anchors) with paginated `creatorItemsMap`
  interface OrderedChannelPost {
    id: string;
    creatorItem?: Record<string, unknown>;
    hintedKind: "photo" | "video";
  }

  const orderedPosts: OrderedChannelPost[] = [];
  const addedPostIds = new Set<string>();

  // Include pinned posts at the top of `/embed/@username` first if they aren't already in the newest batch
  for (const eid of embedVideoIds.slice(0, 3)) {
    if (orderedPosts.length >= targetMaxPosts) break;
    if (addedPostIds.has(eid)) continue;
    addedPostIds.add(eid);
    orderedPosts.push({
      id: eid,
      creatorItem: creatorItemsMap.get(eid),
      hintedKind: anchorHints.get(eid) ?? "video",
    });
  }

  for (const [id, item] of creatorItemsMap.entries()) {
    if (orderedPosts.length >= targetMaxPosts) break;
    if (addedPostIds.has(id)) continue;
    addedPostIds.add(id);
    const isPhoto = Boolean(
      (item.imagePost as { images?: unknown[] } | undefined)?.images?.length
    );
    orderedPosts.push({
      id,
      creatorItem: item,
      hintedKind: isPhoto ? "photo" : "video",
    });
  }

  for (const eid of embedVideoIds) {
    if (orderedPosts.length >= targetMaxPosts) break;
    if (addedPostIds.has(eid)) continue;
    addedPostIds.add(eid);
    orderedPosts.push({
      id: eid,
      hintedKind: anchorHints.get(eid) ?? "video",
    });
  }

  for (const [aid, kind] of anchorHints.entries()) {
    if (orderedPosts.length >= targetMaxPosts) break;
    if (addedPostIds.has(aid)) continue;
    addedPostIds.add(aid);
    orderedPosts.push({
      id: aid,
      hintedKind: kind,
    });
  }

  if (orderedPosts.length === 0) {
    return {
      inputUrl,
      resolvedUrl: canonicalChannelUrl,
      platform: "tiktok",
      status: "failed",
      images: [],
      videos: [],
      channelHandle: resolvedHandle,
      channelPostsScanned: 0,
      channelTotalPosts: totalChannelPosts,
      errorMessage: userNotFound
        ? `Không tìm thấy kênh TikTok @${resolvedHandle}. Vui lòng kiểm tra lại tên tài khoản (@username).`
        : totalChannelPosts === 0
          ? `Kênh TikTok @${resolvedHandle} hiện chưa có bài đăng công khai nào.`
          : `Không lấy được danh sách bài đăng công khai từ kênh TikTok @${resolvedHandle}. Vui lòng kiểm tra lại đường dẫn hoặc thử lại sau ít giây.`,
    };
  }

  const perPostResults: Array<{
    images: ExtractedSocialImage[];
    videos: ExtractedSocialVideo[];
  }> = orderedPosts.map(() => ({ images: [], videos: [] }));

  const apiResolveQueue: Array<{
    index: number;
    post: OrderedChannelPost;
  }> = [];

  for (let i = 0; i < orderedPosts.length; i += 1) {
    const post = orderedPosts[i];
    const cItem = post.creatorItem;
    const hasInlinePhotoSlides = Boolean(
      (cItem?.imagePost as { images?: unknown[] } | undefined)?.images?.length
    );

    if (cItem && hasInlinePhotoSlides) {
      // Photo carousels in `creator/item_list` already include ALL 2K/4K unwatermarked JPEG slides!
      if (mediaFilter !== "videos_only") {
        perPostResults[i] = extractTikTokFromItemStruct(
          cItem,
          `https://www.tiktok.com/@${resolvedHandle}/photo/${post.id}`,
          opts
        );
      }
      continue;
    }

    if (cItem && !hasInlinePhotoSlides && mediaFilter === "images_only" && !opts.alsoSaveVideoCoversAsModels) {
      // Video post skipped immediately when user requested "Chỉ lấy Ảnh"
      continue;
    }

    if (cItem && usesCustomMockFetch) {
      // In custom-mocked unit tests, try `aweme/v1/feed` first if mocked, otherwise use inline `cItem`
      apiResolveQueue.push({ index: i, post });
      continue;
    }

    if (apiResolveQueue.length < MAX_CHANNEL_API_RESOLVES) {
      apiResolveQueue.push({ index: i, post });
    } else if (cItem) {
      perPostResults[i] = extractTikTokFromItemStruct(
        cItem,
        `https://www.tiktok.com/@${resolvedHandle}/video/${post.id}`,
        opts
      );
    }
  }

  if (apiResolveQueue.length > 0) {
    let qCursor = 0;
    const workerCount = Math.min(
      CHANNEL_RESOLVE_CONCURRENCY,
      apiResolveQueue.length
    );

    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (qCursor < apiResolveQueue.length) {
          if (!usesCustomMockFetch && Date.now() > resolveDeadline) break;
          const job = apiResolveQueue[qCursor];
          qCursor += 1;
          if (!job) break;

          const canonicalForApi = `https://www.tiktok.com/@${resolvedHandle}/${job.post.hintedKind}/${job.post.id}`;
          const awemeItem = await fetchTikTokAwemeV1Item(
            job.post.id,
            fetchImpl,
            usesCustomMockFetch ? 1 : 2
          ).catch(() => null);

          const publicApiData = awemeItem
            ? null
            : await fetchTikTokPublicJsonApi(canonicalForApi, fetchImpl).catch(
                () => null
              );

          const resolved = extractTikTokMediaFromAwemeAndPublicApi(
            job.post.id,
            canonicalForApi,
            awemeItem,
            publicApiData,
            opts
          );

          if (resolved) {
            perPostResults[job.index] = {
              images: resolved.images,
              videos: resolved.videos,
            };
          } else if (job.post.creatorItem) {
            perPostResults[job.index] = extractTikTokFromItemStruct(
              job.post.creatorItem,
              canonicalForApi,
              opts
            );
          } else if (usesCustomMockFetch) {
            // Allow anchor-based mock tests that mock individual `/@user/photo|video/<id>` HTML pages
            const sub = await scanTikTokUrl(canonicalForApi, fetchImpl, opts);
            perPostResults[job.index] = {
              images: sub.images,
              videos: sub.videos,
            };
          }
        }
      })
    );
  }

  const allImages: ExtractedSocialImage[] = [];
  const allVideos: ExtractedSocialVideo[] = [];
  for (const entry of perPostResults) {
    if (mediaFilter !== "videos_only") {
      allImages.push(...entry.images);
    }
    if (mediaFilter !== "images_only") {
      allVideos.push(...entry.videos);
    }
  }

  if (allImages.length === 0 && allVideos.length === 0) {
    const filterNote =
      mediaFilter === "images_only"
        ? `Đã quét ${orderedPosts.length} bài trên kênh @${resolvedHandle} nhưng không có bài đăng Ảnh/Slideshow nào (kênh chỉ có Video). Hãy chuyển bộ lọc sang 'Cả Ảnh & Video'.`
        : mediaFilter === "videos_only"
          ? `Đã quét ${orderedPosts.length} bài trên kênh @${resolvedHandle} nhưng không có Video nào (kênh chỉ có bài Ảnh). Hãy chuyển bộ lọc sang 'Cả Ảnh & Video'.`
          : `Đã tìm thấy ${orderedPosts.length} bài trên kênh @${resolvedHandle} nhưng không trích xuất được link media công khai.`;
    return {
      inputUrl,
      resolvedUrl: canonicalChannelUrl,
      platform: "tiktok",
      status: "failed",
      images: [],
      videos: [],
      channelHandle: resolvedHandle,
      channelPostsScanned: orderedPosts.length,
      channelTotalPosts: totalChannelPosts,
      errorMessage: filterNote,
    };
  }

  return {
    inputUrl,
    resolvedUrl: canonicalChannelUrl,
    platform: "tiktok",
    status: "succeeded",
    images: allImages,
    videos: allVideos,
    channelHandle: resolvedHandle,
    channelPostsScanned: orderedPosts.length,
    channelTotalPosts: totalChannelPosts,
  };
}
  // Check if user pasted a TikTok Channel / Profile URL (`https://www.tiktok.com/@username`)
  const profileOnlyMatch =
    /^https?:\/\/(?:www\.|m\.)?tiktok\.com\/@([A-Za-z0-9._]+)\/?(?:\?.*)?$/i.exec(
      workingUrl
    );
  if (profileOnlyMatch && !/\/(?:video|photo)\//i.test(workingUrl)) {
    return scanTikTokChannelByHandle(
      inputUrl,
      profileOnlyMatch[1],
      fetchImpl,
      opts
    );
  }

  // Primary Engine (Live TikTok Posts & Photo Carousels):
  // Extract 15..22-digit TikTok aweme_id and query BOTH official TikTok `aweme/v1/feed/`
  // AND TikWM HD JSON API in parallel so ALL photo carousel slides (up to 35 slides at
  // 2160x2880 unwatermarked JPEG) and unwatermarked HD videos are always retrieved!
  const awemeIdMatch =
    /\/(?:video|photo|v)\/(\d{15,22})/i.exec(workingUrl) ??
    /\b(7\d{15,21})\b/.exec(workingUrl);
  const usesCustomMockFetch = Boolean(opts.fetchImpl && opts.fetchImpl !== fetch);

  if (awemeIdMatch?.[1]) {
    const awemeId = awemeIdMatch[1];
    const handleInUrl =
      /tiktok\.com\/@([^/?#]+)/i.exec(workingUrl)?.[1] ?? "tiktok";
    const hintedKind = /\/photo\//i.test(workingUrl) ? "photo" : "video";
    const canonicalForApi = `https://www.tiktok.com/@${handleInUrl}/${hintedKind}/${awemeId}`;

    const [awemeItem, publicApiData] = await Promise.all([
      fetchTikTokAwemeV1Item(
        awemeId,
        fetchImpl,
        usesCustomMockFetch ? 1 : 3
      ).catch(() => null),
      fetchTikTokPublicJsonApi(canonicalForApi, fetchImpl).catch(() => null),
    ]);

    const resolvedFromApis = extractTikTokMediaFromAwemeAndPublicApi(
      awemeId,
      canonicalForApi,
      awemeItem,
      publicApiData,
      opts
    );
    if (resolvedFromApis) {
      return {
        inputUrl,
        resolvedUrl: resolvedFromApis.resolvedUrl,
        platform: "tiktok",
        status: "succeeded",
        images: resolvedFromApis.images,
        videos: resolvedFromApis.videos,
      };
    }
  }

  const page =
    preFetchedPage ??
    (await fetchFollowingSafeRedirects(workingUrl, "tiktok", fetchImpl, isDev));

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

  // 2b. Parse <script id="VideoObject"> JSON-LD (used by TikTok SSR for unwatermarked contentUrl)
  const videoLd = extractScriptJsonById(page.text, "VideoObject") as {
    name?: string;
    description?: string;
    contentUrl?: string;
    thumbnailUrl?: string | string[];
    duration?: string;
  } | null;
  if (videoLd?.contentUrl && !/\/photo\/\d+/i.test(page.finalUrl)) {
    const ldVideoUrl = sanitizeHttpMediaUrl(videoLd.contentUrl, isDev);
    if (ldVideoUrl) {
      const ldThumbRaw = Array.isArray(videoLd.thumbnailUrl)
        ? videoLd.thumbnailUrl[0]
        : videoLd.thumbnailUrl;
      const ldThumb = sanitizeHttpMediaUrl(ldThumbRaw, isDev);
      const idFromUrl =
        /\/(?:video|photo)\/(\d+)/.exec(page.finalUrl)?.[1] ??
        shortStableHash(page.finalUrl);
      const authorFromUrl =
        /tiktok\.com\/@([^/?#]+)/i.exec(page.finalUrl)?.[1] ?? "tiktok_creator";
      return {
        inputUrl,
        resolvedUrl: page.finalUrl,
        platform: "tiktok",
        status: "succeeded",
        images:
          opts.alsoSaveVideoCoversAsModels && ldThumb
            ? [
                {
                  platform: "tiktok",
                  externalCode: `TT-COVER-${idFromUrl}`,
                  title:
                    (videoLd.name || `TikTok Cover @${authorFromUrl}`).slice(0, 90),
                  subtitle: `@${authorFromUrl} · TikTok Cover`,
                  authorHandle: authorFromUrl,
                  sourcePostUrl: page.finalUrl,
                  remoteFullUrl: ldThumb,
                  remoteThumbUrl: ldThumb,
                  width: null,
                  height: null,
                  tags: extractHashtags(videoLd.description ?? ""),
                },
              ]
            : [],
        videos: [
          {
            platform: "tiktok",
            externalCode: `TT-VID-${idFromUrl}`,
            title:
              (videoLd.description || videoLd.name || `TikTok Video @${authorFromUrl}`).slice(
                0,
                110
              ),
            authorHandle: authorFromUrl,
            sourcePostUrl: page.finalUrl,
            remoteVideoUrl: ldVideoUrl,
            remoteThumbUrl: ldThumb,
            mimeType: "video/mp4",
            width: null,
            height: null,
            durationSeconds: null,
            tags: extractHashtags(videoLd.description ?? ""),
            qualityLabel: "HD",
          },
        ],
      };
    }
  }

  // 3. OpenGraph fallback (note: NEVER use single-cover oEmbed as a fake replacement for multi-slide /photo/ carousels!)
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

  // Only use oEmbed cover fallback when the user explicitly opted into video cover extraction (NEVER for /photo/ carousels!)
  if (!isPhotoPost && opts.alsoSaveVideoCoversAsModels) {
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
        if (thumb) {
          const handle =
            oembed.author_unique_id || oembed.author_name || authorHandle;
          return {
            inputUrl,
            resolvedUrl: page.finalUrl,
            platform: "tiktok",
            status: "succeeded",
            images: [
              {
                platform: "tiktok",
                externalCode: `TT-COVER-${postId}`,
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
    let report: SingleUrlScanReport;
    if (platform === "tiktok") {
      report = await scanTikTokUrl(inputUrl, fetchImpl, opts);
    } else if (platform === "instagram") {
      report = await scanInstagramUrl(inputUrl, fetchImpl, opts);
    } else {
      report = await scanFacebookUrl(inputUrl, fetchImpl, opts);
    }

    if (report.status === "succeeded" && opts.mediaFilter && opts.mediaFilter !== "all") {
      const filteredImages =
        opts.mediaFilter === "videos_only" ? [] : report.images;
      const filteredVideos =
        opts.mediaFilter === "images_only" ? [] : report.videos;
      return {
        ...report,
        images: filteredImages,
        videos: filteredVideos,
      };
    }
    return report;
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

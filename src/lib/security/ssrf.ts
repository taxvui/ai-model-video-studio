export const KLING_MEDIA_HOST_SUFFIXES = [
  "klingai.com",
  "kling.ai",
  "inkwai.com",
  "kwai.net",
  "kwaicdn.com",
  "kwimgs.com",
  "yximgs.com",
  "ksyun.com",
] as const;

export const GEMINI_MEDIA_HOST_SUFFIXES = [
  "googleapis.com",
  "googleusercontent.com",
  "gvt1.com",
] as const;

export const TIKTOK_HOST_SUFFIXES = [
  "tiktok.com",
  "tiktokv.com",
  "tiktokv.us",
  "tiktokv.eu",
  "tiktokcdn.com",
  "tiktokcdn-us.com",
  "tiktokcdn-eu.com",
  "byteoversea.com",
  "ibytedtos.com",
  "ibyteimg.com",
  "muscdn.com",
  "musical.ly",
  "ttwstatic.com",
  "tikwm.com",
] as const;

export const INSTAGRAM_HOST_SUFFIXES = [
  "instagram.com",
  "instagr.am",
  "cdninstagram.com",
  "fbcdn.net",
] as const;

export const FACEBOOK_HOST_SUFFIXES = [
  "facebook.com",
  "fb.com",
  "fb.watch",
  "fbcdn.net",
  "fbsbx.com",
] as const;

export const SOCIAL_MEDIA_HOST_SUFFIXES = [
  ...TIKTOK_HOST_SUFFIXES,
  ...INSTAGRAM_HOST_SUFFIXES,
  ...FACEBOOK_HOST_SUFFIXES,
] as const;

const DEFAULT_ALLOWED_MEDIA_SUFFIXES = [
  ...KLING_MEDIA_HOST_SUFFIXES,
  ...SOCIAL_MEDIA_HOST_SUFFIXES,
  "ai-portrait-gallery.pages.dev",
  "raw.githubusercontent.com",
  "hruiccc.github.io",
  "public.blob.vercel-storage.com",
  "r2.cloudflarestorage.com",
];

export function isAllowedSocialMediaUrl(rawUrl: string): boolean {
  try {
    const parsed = validateSafeOutboundUrl(rawUrl, {
      extraAllowedHosts: [...SOCIAL_MEDIA_HOST_SUFFIXES],
    });
    const host = parsed.hostname.toLowerCase();
    return SOCIAL_MEDIA_HOST_SUFFIXES.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`)
    );
  } catch {
    return false;
  }
}

export function isAllowedKlingCdnUrl(rawUrl: string): boolean {
  try {
    const parsed = validateSafeOutboundUrl(rawUrl);
    const host = parsed.hostname.toLowerCase();
    return KLING_MEDIA_HOST_SUFFIXES.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`)
    );
  } catch {
    return false;
  }
}

export function isAllowedGeminiDownloadUrl(
  rawUrl: string,
  configuredBaseUrl?: string
): boolean {
  try {
    const extraHosts: string[] = [...GEMINI_MEDIA_HOST_SUFFIXES];
    let allowHttpInDev = false;
    if (configuredBaseUrl) {
      try {
        const baseParsed = new URL(configuredBaseUrl);
        if (baseParsed.hostname) {
          extraHosts.push(baseParsed.hostname.toLowerCase());
        }
        if (
          baseParsed.protocol === "http:" &&
          (baseParsed.hostname === "localhost" || baseParsed.hostname === "127.0.0.1")
        ) {
          allowHttpInDev = true;
        }
      } catch {
        // ignore invalid base url override
      }
    }
    const parsed = validateSafeOutboundUrl(rawUrl, {
      extraAllowedHosts: extraHosts,
      allowHttpInDev,
      isDevelopment: allowHttpInDev,
    });
    const host = parsed.hostname.toLowerCase();
    return extraHosts.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`)
    );
  } catch {
    return false;
  }
}

function isPrivateOrReservedIpv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number.parseInt(p, 10));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = nums;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local & cloud metadata 169.254.169.254
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateOrReservedHost(hostname: string, allowLocalhost: boolean): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    lower === "localhost" ||
    lower === "127.0.0.1" ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal")
  ) {
    return !allowLocalhost;
  }
  if (lower === "::1" || lower === "::" || lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) {
    return true;
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(lower)) {
    return isPrivateOrReservedIpv4(lower);
  }
  // Numeric / octal / hex IP obfuscation checks
  if (/^(0x[0-9a-f]+|\d+)$/i.test(lower)) {
    return true;
  }
  return false;
}

const SAFE_HOSTNAME_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789-.";
const MAX_SSRF_REDIRECT_HOPS = 5;

function reconstructUntaintedHostname(validatedLowerHost: string): string {
  if (!validatedLowerHost || validatedLowerHost.length > 253) {
    throw new Error("Invalid hostname length");
  }
  let clean = "";
  for (let i = 0; i < validatedLowerHost.length; i += 1) {
    const idx = SAFE_HOSTNAME_ALPHABET.indexOf(validatedLowerHost[i]);
    if (idx < 0) {
      throw new Error(`Disallowed character in hostname: ${validatedLowerHost}`);
    }
    clean += SAFE_HOSTNAME_ALPHABET[idx];
  }
  if (
    clean.startsWith(".") ||
    clean.endsWith(".") ||
    clean.startsWith("-") ||
    clean.endsWith("-") ||
    clean.includes("..")
  ) {
    throw new Error(`Malformed hostname: ${clean}`);
  }
  return clean;
}

export interface SafeUrlOptions {
  extraAllowedHosts?: string[];
  allowHttpInDev?: boolean;
  isDevelopment?: boolean;
}

export function buildSafeOutboundHref(
  rawUrl: string,
  options: SafeUrlOptions = {}
): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid URL format");
  }

  const isDev = Boolean(options.isDevelopment);
  const allowHttp = Boolean(options.allowHttpInDev && isDev);
  if (parsed.protocol !== "https:" && !(allowHttp && parsed.protocol === "http:")) {
    throw new Error(`Disallowed URL protocol: ${parsed.protocol}`);
  }

  if (parsed.username || parsed.password) {
    throw new Error("URLs with embedded credentials are not allowed");
  }

  const hostname = parsed.hostname.toLowerCase();
  const allowLocalDevPort =
    isDev && allowHttp && (hostname === "localhost" || hostname === "127.0.0.1");
  if (isPrivateOrReservedHost(hostname, allowLocalDevPort)) {
    throw new Error(`Blocked private or internal host: ${hostname}`);
  }

  let untaintedPort = "";
  if (parsed.port !== "") {
    if (!allowLocalDevPort) {
      throw new Error(`Disallowed non-standard outbound port: ${parsed.port}`);
    }
    const portNum = Number.parseInt(parsed.port, 10);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      throw new Error(`Invalid port number: ${parsed.port}`);
    }
    untaintedPort = `:${portNum}`;
  }

  const allowlist = [
    ...DEFAULT_ALLOWED_MEDIA_SUFFIXES,
    ...(options.extraAllowedHosts ?? []).map((h) => h.toLowerCase()).filter(Boolean),
  ];

  const isAllowed = allowlist.some(
    (suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`)
  );
  if (!isAllowed) {
    throw new Error(`Host is not in the permitted media allowlist: ${hostname}`);
  }

  // Reconstruct protocol + host + port strictly from untainted constants so no user taint
  // can ever control the request origin, and strip leading slashes/backslashes on pathname.
  const safeProtocol = parsed.protocol === "http:" ? "http:" : "https:";
  const untaintedHost = reconstructUntaintedHostname(hostname);
  const safeOriginWithSlash = `${safeProtocol}//${untaintedHost}${untaintedPort}/`;
  const cleanPathname = parsed.pathname.replace(/^[/\\]+/, "");

  return `${safeOriginWithSlash}${cleanPathname}${parsed.search}${parsed.hash}`;
}

export function validateSafeOutboundUrl(
  rawUrl: string,
  options: SafeUrlOptions = {}
): URL {
  return new URL(buildSafeOutboundHref(rawUrl, options));
}

export async function ssrfSafeFetch(
  rawUrl: string,
  init: RequestInit = {},
  options: SafeUrlOptions & { maxBytes?: number; timeoutMs?: number } = {}
): Promise<Response> {
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 60_000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let candidateUrl = rawUrl;
    for (let hop = 0; hop <= MAX_SSRF_REDIRECT_HOPS; hop += 1) {
      const safeHref = buildSafeOutboundHref(candidateUrl, options);
      const res = await fetch(safeHref, {
        ...init,
        redirect: "manual",
        signal: init.signal ?? controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) {
          throw new Error("Redirect response missing Location header");
        }
        if (hop === MAX_SSRF_REDIRECT_HOPS) {
          throw new Error("Too many outbound redirects");
        }
        candidateUrl = new URL(loc, safeHref).toString();
        continue;
      }

      const contentLengthHeader = res.headers.get("content-length");
      if (options.maxBytes && contentLengthHeader) {
        const size = Number.parseInt(contentLengthHeader, 10);
        if (Number.isFinite(size) && size > options.maxBytes) {
          throw new Error(
            `Remote payload exceeds max allowed size (${size} > ${options.maxBytes})`
          );
        }
      }

      return res;
    }

    throw new Error("Too many outbound redirects");
  } finally {
    clearTimeout(timer);
  }
}

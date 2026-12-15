const encoder = new TextEncoder();

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function fromHex(hex: string): Uint8Array {
  const clean = hex.trim();
  if (clean.length % 2 !== 0) {
    throw new Error("Invalid hex length");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    const byte = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) throw new Error("Invalid hex character");
    out[i] = byte;
  }
  return out;
}

export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function fromBase64Url(input: string): Uint8Array {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const mod = padded.length % 4;
  const normalized = mod === 0 ? padded : padded + "=".repeat(4 - mod);
  const binary = atob(normalized);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.includes(",") ? b64.split(",")[1] ?? "" : b64;
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function randomTokenHex(byteLength = 32): string {
  const buf = new Uint8Array(byteLength);
  crypto.getRandomValues(buf);
  return toHex(buf);
}

export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const input = typeof data === "string" ? encoder.encode(data) : data;
  const digest = await crypto.subtle.digest("SHA-256", input as BufferSource);
  return toHex(new Uint8Array(digest));
}

export async function hmacSha256Bytes(
  secret: string | Uint8Array,
  message: string | Uint8Array
): Promise<Uint8Array> {
  const keyBytes = typeof secret === "string" ? encoder.encode(secret) : secret;
  const msgBytes = typeof message === "string" ? encoder.encode(message) : message;
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, msgBytes as BufferSource);
  return new Uint8Array(sig);
}

export async function hmacSha256Hex(
  secret: string,
  message: string
): Promise<string> {
  return toHex(await hmacSha256Bytes(secret, message));
}

export async function timingSafeEqualStrings(a: string, b: string): Promise<boolean> {
  const nonce = new Uint8Array(32);
  crypto.getRandomValues(nonce);
  const [da, db] = await Promise.all([
    hmacSha256Bytes(nonce, a),
    hmacSha256Bytes(nonce, b),
  ]);
  if (da.length !== db.length) return false;
  let diff = 0;
  for (let i = 0; i < da.length; i += 1) {
    diff |= da[i] ^ db[i];
  }
  return diff === 0;
}

export async function pbkdf2HashPassword(
  password: string,
  iterations = 100_000
): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const baseKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: salt as BufferSource,
      iterations,
    },
    baseKey,
    256
  );
  return `pbkdf2_sha256$${iterations}$${toHex(salt)}$${toHex(new Uint8Array(bits))}`;
}

export async function pbkdf2VerifyPassword(
  password: string,
  storedHash: string
): Promise<boolean> {
  const parts = storedHash.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2_sha256") return false;
  const iterations = Number.parseInt(parts[1], 10);
  if (!Number.isFinite(iterations) || iterations < 10_000) return false;
  const salt = fromHex(parts[2]);
  const expectedHex = parts[3];
  const baseKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: salt as BufferSource,
      iterations,
    },
    baseKey,
    256
  );
  const computedHex = toHex(new Uint8Array(bits));
  return timingSafeEqualStrings(computedHex, expectedHex);
}

export async function signJwtHs256(
  payload: Record<string, unknown>,
  secret: string,
  header: Record<string, unknown> = { alg: "HS256", typ: "JWT" }
): Promise<string> {
  const headB64 = toBase64Url(encoder.encode(JSON.stringify(header)));
  const payloadB64 = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const signingInput = `${headB64}.${payloadB64}`;
  const sig = await hmacSha256Bytes(secret, signingInput);
  return `${signingInput}.${toBase64Url(sig)}`;
}

export async function signPayloadToken(
  payload: Record<string, unknown>,
  secret: string
): Promise<string> {
  const jsonB64 = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const sig = toBase64Url(await hmacSha256Bytes(secret, jsonB64));
  return `${jsonB64}.${sig}`;
}

export async function verifyPayloadToken<T extends Record<string, unknown>>(
  token: string,
  secret: string
): Promise<T | null> {
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const jsonB64 = token.slice(0, dot);
  const sigB64 = token.slice(dot + 1);
  if (!jsonB64 || !sigB64) return null;
  const expectedSig = toBase64Url(await hmacSha256Bytes(secret, jsonB64));
  const ok = await timingSafeEqualStrings(sigB64, expectedSig);
  if (!ok) return null;
  try {
    const decoded = new TextDecoder().decode(fromBase64Url(jsonB64));
    const parsed = JSON.parse(decoded) as T & { exp?: number };
    if (typeof parsed.exp === "number" && Date.now() > parsed.exp * 1000) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

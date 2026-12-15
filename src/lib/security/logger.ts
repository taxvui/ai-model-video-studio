const SENSITIVE_KEY_PATTERN =
  /(api[_-]?key|secret|token|password|authorization|cookie|signature|sig|access[_-]?key|jwt)/i;

const SENSITIVE_VALUE_PATTERNS = [
  /Bearer\s+[A-Za-z0-9._-]+/gi,
  /AIza[0-9A-Za-z\-_]{20,}/g,
  /sk-[A-Za-z0-9\-_]{16,}/g,
  /([?&](?:sig|token|key|api_key|secret)=)[^&\s]+/gi,
];

export function redactString(input: string): string {
  let out = input;
  for (const pattern of SENSITIVE_VALUE_PATTERNS) {
    out = out.replace(pattern, (match, prefix) =>
      prefix ? `${prefix}[REDACTED]` : "[REDACTED]"
    );
  }
  return out;
}

export function sanitizeForLog(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[MAX_DEPTH]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
    };
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForLog(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = v ? "[REDACTED]" : "";
      } else {
        out[k] = sanitizeForLog(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export type LogLevel = "debug" | "info" | "warn" | "error";

export function logEvent(
  level: LogLevel,
  event: string,
  meta?: Record<string, unknown>
): void {
  const payload = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(meta ? (sanitizeForLog(meta) as Record<string, unknown>) : {}),
  };
  const line = JSON.stringify(payload);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.info(line);
  }
}

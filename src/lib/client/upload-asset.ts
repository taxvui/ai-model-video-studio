import {
  blobToDataUrl,
  saveVaultAsset,
} from "@/lib/client/local-history-vault";

export type ClientUploadKind =
  | "face"
  | "model"
  | "outfit"
  | "accessory"
  | "pose"
  | "product"
  | "cropped_frame";

export interface UploadedStudioAsset {
  id: string;
  assetKind: ClientUploadKind;
  label: string;
  mimeType: string;
  storageKey: string;
  width: number | null;
  height: number | null;
  sizeBytes: number;
  signedUrl: string;
  inlineDataUrl?: string | null;
}

/**
 * Serverless platforms (Netlify Functions ~4.5-6 MB raw/base64, Vercel 4.5 MB)
 * reject larger single-request payloads at the edge with a plain-text 413 response
 * before Next.js executes. Keep single-shot uploads under 3.2 MB and automatically
 * optimize + chunk larger uploads.
 */
export const DIRECT_UPLOAD_MAX_BYTES = Math.floor(3.2 * 1024 * 1024);
export const UPLOAD_CHUNK_SIZE_BYTES = Math.floor(2.2 * 1024 * 1024);
/** Keep native PNG/JPEG/WebP references up to 8 MB 100% byte-identical (chunk-uploaded when > 3.2 MB) so facial skin pores & garment weave lose zero sharpness */
const MAX_LOSSLESS_PASSTHROUGH_NATIVE_BYTES = 8 * 1024 * 1024;
const MAX_UPLOAD_BYTES_AFTER_OPTIMIZE = 20 * 1024 * 1024;
const MAX_RAW_LOCAL_IMAGE_BYTES = 45 * 1024 * 1024;
const MAX_OPTIMIZED_IMAGE_DIMENSION = 4096;
const SERVER_NATIVE_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);

export async function readApiJson<T>(
  res: Response,
  locale: "vi" | "en" = "vi"
): Promise<{ ok: boolean; status: number; data: T | null; errorMessage?: string }> {
  let rawText = "";
  try {
    rawText = await res.text();
  } catch {
    rawText = "";
  }

  let parsed: Record<string, unknown> | null = null;
  const trimmed = rawText.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      parsed = null;
    }
  }

  if (res.ok && parsed) {
    return { ok: true, status: res.status, data: parsed as unknown as T };
  }

  if (!res.ok) {
    const serverError =
      parsed && typeof parsed.error === "string" && parsed.error.trim()
        ? parsed.error.trim()
        : undefined;

    if (serverError) {
      return { ok: false, status: res.status, data: null, errorMessage: serverError };
    }

    if (res.status === 413) {
      return {
        ok: false,
        status: 413,
        data: null,
        errorMessage:
          locale === "vi"
            ? "Dung lượng ảnh vượt quá giới hạn gói tin máy chủ (413). Hệ thống chỉ hỗ trợ ảnh tối đa 20 MB."
            : "Image payload exceeds server request limit (413). Maximum supported upload size is 20 MB.",
      };
    }

    if (res.status === 401) {
      return {
        ok: false,
        status: 401,
        data: null,
        errorMessage:
          locale === "vi"
            ? "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."
            : "Your session has expired. Please sign in again.",
      };
    }

    if (res.status === 502 || res.status === 504) {
      return {
        ok: false,
        status: res.status,
        data: null,
        errorMessage:
          locale === "vi"
            ? `Máy chủ phản hồi quá thời gian (${res.status}). Vui lòng thử lại.`
            : `Server gateway timeout (${res.status}). Please retry.`,
      };
    }

    if (res.status === 500 || res.status === 503) {
      const plainErr = trimmed && !trimmed.startsWith("<") ? trimmed.slice(0, 140) : "";
      return {
        ok: false,
        status: res.status,
        data: null,
        errorMessage:
          plainErr ||
          (locale === "vi"
            ? `Máy chủ gặp lỗi cấu hình hoặc kết nối (HTTP ${res.status}). Vui lòng kiểm tra DATABASE_URL / AUTH_SECRET trong Environment Variables và Redeploy.`
            : `Server configuration or runtime error (HTTP ${res.status}). Check DATABASE_URL / AUTH_SECRET in Environment Variables and redeploy.`),
      };
    }

    const plainPreview = trimmed && !trimmed.startsWith("<")
      ? trimmed.slice(0, 140)
      : "";
    return {
      ok: false,
      status: res.status,
      data: null,
      errorMessage:
        plainPreview ||
        (locale === "vi"
          ? `Yêu cầu thất bại (HTTP ${res.status}).`
          : `Request failed (HTTP ${res.status}).`),
    };
  }

  return {
    ok: false,
    status: res.status,
    data: null,
    errorMessage:
      locale === "vi"
        ? "Phản hồi từ máy chủ bị rỗng hoặc không đúng định dạng JSON."
        : "Received empty or invalid JSON response from server.",
  };
}

function replaceFileExtension(name: string, ext: string): string {
  const base = name.replace(/\.[^.]+$/, "") || "reference";
  return `${base}.${ext}`;
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mimeType, quality);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Keeps small native PNG/JPEG/WebP files byte-identical, while automatically
 * normalizing large (> 3.2 MB) or non-native (AVIF/BMP/GIF) browser images into
 * a high-resolution (up to 3072px) alpha-preserving WebP/JPEG so outfit/product
 * details & transparency remain crisp and upload fast on serverless platforms.
 */
export async function prepareImageFileForUpload(
  file: File,
  opts?: { requirePngOrJpeg?: boolean }
): Promise<File> {
  const requirePngOrJpeg = Boolean(opts?.requirePngOrJpeg);
  const isNativeMime = requirePngOrJpeg
    ? file.type === "image/png" || file.type === "image/jpeg"
    : SERVER_NATIVE_MIMES.has(file.type);
  if (
    isNativeMime &&
    file.size > 0 &&
    file.size <= MAX_LOSSLESS_PASSTHROUGH_NATIVE_BYTES
  ) {
    return file;
  }

  if (
    typeof window === "undefined" ||
    typeof document === "undefined" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function"
  ) {
    return file;
  }

  let objectUrl: string | null = null;
  try {
    objectUrl = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Browser could not decode image"));
      el.src = objectUrl!;
    });

    const srcWidth = img.naturalWidth || img.width;
    const srcHeight = img.naturalHeight || img.height;
    if (!srcWidth || !srcHeight) {
      return file;
    }

    const maxEdge = Math.max(srcWidth, srcHeight);
    const scale =
      maxEdge > MAX_OPTIMIZED_IMAGE_DIMENSION
        ? MAX_OPTIMIZED_IMAGE_DIMENSION / maxEdge
        : 1;
    const targetWidth = Math.max(1, Math.round(srcWidth * scale));
    const targetHeight = Math.max(1, Math.round(srcHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return file;
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    let outBlob: Blob | null = null;
    let outExt = "webp";

    if (requirePngOrJpeg) {
      // Kling Image-to-Video strictly accepts PNG/JPG only (not WebP)
      ctx.save();
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = "#11131a";
      ctx.fillRect(0, 0, targetWidth, targetHeight);
      ctx.restore();
      outBlob = await canvasToBlob(canvas, "image/jpeg", 0.95);
      outExt = "jpg";
    } else {
      // WebP preserves full alpha transparency (essential for outfit cutouts) at ~10x smaller size than PNG
      outBlob = await canvasToBlob(canvas, "image/webp", 0.95);
      outExt = "webp";

      if (!outBlob || outBlob.type !== "image/webp") {
        outBlob = await canvasToBlob(canvas, "image/jpeg", 0.95);
        outExt = "jpg";
      }

      if (outBlob && outBlob.size > MAX_LOSSLESS_PASSTHROUGH_NATIVE_BYTES) {
        const compactBlob = await canvasToBlob(canvas, "image/webp", 0.9);
        if (compactBlob && compactBlob.type === "image/webp" && compactBlob.size < outBlob.size) {
          outBlob = compactBlob;
          outExt = "webp";
        }
      }
    }

    if (!outBlob || outBlob.size <= 0) {
      return file;
    }

    if (isNativeMime && outBlob.size >= file.size) {
      return file;
    }

    return new File([outBlob], replaceFileExtension(file.name, outExt), {
      type: outBlob.type,
      lastModified: Date.now(),
    });
  } catch {
    return file;
  } finally {
    if (objectUrl) {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // ignore revoke errors
      }
    }
  }
}

async function computeBrowserSha256Hex(bytes: Uint8Array): Promise<string | undefined> {
  try {
    if (typeof crypto === "undefined" || !crypto.subtle) return undefined;
    const buf = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buf).set(bytes);
    const hash = await crypto.subtle.digest("SHA-256", buf);
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return undefined;
  }
}

async function uploadViaChunks(params: {
  file: File;
  kind: ClientUploadKind;
  label: string;
  originalName: string;
  locale: "vi" | "en";
  uploadId?: string;
  onProgress?: (pct: number) => void;
}): Promise<UploadedStudioAsset> {
  const { file, kind, label, originalName, locale, onProgress } = params;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const totalChunks = Math.max(1, Math.ceil(bytes.byteLength / UPLOAD_CHUNK_SIZE_BYTES));
  const uploadId = params.uploadId ?? crypto.randomUUID();
  const fullSha256 = await computeBrowserSha256Hex(bytes);

  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex += 1) {
    const start = chunkIndex * UPLOAD_CHUNK_SIZE_BYTES;
    const end = Math.min(bytes.byteLength, start + UPLOAD_CHUNK_SIZE_BYTES);
    const slice = bytes.slice(start, end);
    const chunkSha = await computeBrowserSha256Hex(slice);

    const qs = new URLSearchParams({
      uploadId,
      chunkIndex: String(chunkIndex),
      totalChunks: String(totalChunks),
    });
    if (chunkSha) qs.set("sha256", chunkSha);

    const chunkRes = await fetch(`/api/uploads/chunk?${qs.toString()}`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: slice,
    });

    const parsedChunk = await readApiJson<{ ok: boolean }>(chunkRes, locale);
    if (!parsedChunk.ok) {
      throw new Error(
        parsedChunk.errorMessage ||
          (locale === "vi"
            ? `Lỗi tải phân mảnh ${chunkIndex + 1}/${totalChunks}`
            : `Failed uploading chunk ${chunkIndex + 1}/${totalChunks}`)
      );
    }

    onProgress?.(Math.round(((chunkIndex + 1) / (totalChunks + 1)) * 100));
  }

  const completeRes = await fetch("/api/uploads/complete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      mode: "chunks",
      uploadId,
      totalChunks,
      kind,
      label,
      originalName,
      expectedSha256: fullSha256,
      expectedSizeBytes: bytes.byteLength,
    }),
  });

  const parsedComplete = await readApiJson<{ asset: UploadedStudioAsset }>(
    completeRes,
    locale
  );
  if (!parsedComplete.ok || !parsedComplete.data?.asset) {
    throw new Error(
      parsedComplete.errorMessage ||
        (locale === "vi" ? "Không thể hoàn tất tải ảnh lên" : "Could not finalize upload")
    );
  }

  onProgress?.(100);
  const completedAsset = parsedComplete.data.asset;
  const inlineUrl =
    completedAsset.inlineDataUrl ?? (await blobToDataUrl(file));
  if (inlineUrl) {
    void saveVaultAsset({
      id: completedAsset.id,
      assetKind: completedAsset.assetKind,
      label: completedAsset.label,
      mimeType: completedAsset.mimeType,
      dataUrl: inlineUrl,
      width: completedAsset.width,
      height: completedAsset.height,
      createdAt: new Date().toISOString(),
      savedAtMs: Date.now(),
    });
  }
  return completedAsset;
}

export async function uploadStudioAsset(params: {
  file: File;
  kind: ClientUploadKind;
  label?: string;
  locale?: "vi" | "en";
  onProgress?: (pct: number) => void;
}): Promise<UploadedStudioAsset> {
  const locale = params.locale ?? "vi";
  const rawFile = params.file;
  const effectiveLabel = (params.label ?? rawFile.name).trim() || rawFile.name;

  if (rawFile.size <= 0) {
    throw new Error(
      locale === "vi" ? "Tệp ảnh rỗng (0 byte)." : "Selected image file is empty."
    );
  }

  if (rawFile.size > MAX_RAW_LOCAL_IMAGE_BYTES) {
    throw new Error(
      locale === "vi"
        ? "Ảnh gốc vượt quá 45 MB. Vui lòng chọn ảnh có dung lượng nhỏ hơn."
        : "Source image exceeds 45 MB. Please choose a smaller image."
    );
  }

  params.onProgress?.(10);
  const requirePngOrJpeg =
    params.kind === "model" || params.kind === "cropped_frame";
  const preparedFile = await prepareImageFileForUpload(rawFile, {
    requirePngOrJpeg,
  });

  if (preparedFile.size > MAX_UPLOAD_BYTES_AFTER_OPTIMIZE) {
    throw new Error(
      locale === "vi"
        ? "Ảnh sau khi tối ưu vẫn vượt quá giới hạn 20 MB. Vui lòng chọn ảnh nhẹ hơn."
        : "Image still exceeds the 20 MB limit after optimization. Please choose a smaller image."
    );
  }

  const uploadId = crypto.randomUUID();
  if (preparedFile.size > DIRECT_UPLOAD_MAX_BYTES) {
    return uploadViaChunks({
      file: preparedFile,
      kind: params.kind,
      label: effectiveLabel,
      originalName: rawFile.name,
      locale,
      uploadId,
      onProgress: params.onProgress,
    });
  }

  const preparedBytes = new Uint8Array(await preparedFile.arrayBuffer());
  const singleSha = await computeBrowserSha256Hex(preparedBytes);

  const fd = new FormData();
  fd.append("file", preparedFile);
  fd.append("kind", params.kind);
  fd.append("label", effectiveLabel);
  if (singleSha) fd.append("sha256", singleSha);

  const headers: Record<string, string> = {
    "x-upload-id": uploadId,
  };
  if (singleSha) headers["x-content-sha256"] = singleSha;

  const res = await fetch("/api/uploads", {
    method: "POST",
    headers,
    body: fd,
  });

  // If a serverless proxy still enforced a tighter body limit, seamlessly retry via chunks using the same uploadId
  if (res.status === 413) {
    return uploadViaChunks({
      file: preparedFile,
      kind: params.kind,
      label: effectiveLabel,
      originalName: rawFile.name,
      locale,
      uploadId,
      onProgress: params.onProgress,
    });
  }

  const parsed = await readApiJson<{ asset: UploadedStudioAsset }>(res, locale);
  if (!parsed.ok || !parsed.data?.asset) {
    throw new Error(
      parsed.errorMessage ||
        (locale === "vi" ? "Tải ảnh lên thất bại" : "Image upload failed")
    );
  }

  params.onProgress?.(100);
  const uploadedAsset = parsed.data.asset;
  const inlineUrl =
    uploadedAsset.inlineDataUrl ?? (await blobToDataUrl(preparedFile));
  if (inlineUrl) {
    void saveVaultAsset({
      id: uploadedAsset.id,
      assetKind: uploadedAsset.assetKind,
      label: uploadedAsset.label,
      mimeType: uploadedAsset.mimeType,
      dataUrl: inlineUrl,
      width: uploadedAsset.width,
      height: uploadedAsset.height,
      createdAt: new Date().toISOString(),
      savedAtMs: Date.now(),
    });
  }
  return uploadedAsset;
}

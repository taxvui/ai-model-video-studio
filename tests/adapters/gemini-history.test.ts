import { describe, expect, it, vi } from "vitest";
import {
  extractGeminiFileId,
  GeminiMediaHistoryService,
  inferGeminiMediaType,
  parseGeminiDurationSeconds,
} from "@/lib/providers/image/gemini-history";
import { bytesToBase64 } from "@/lib/security/crypto";

describe("GeminiMediaHistoryService", () => {
  it("extracts valid Gemini file IDs from names, URIs, and download URIs", () => {
    expect(extractGeminiFileId("files/abc-123")).toBe("abc-123");
    expect(
      extractGeminiFileId(
        "https://generativelanguage.googleapis.com/v1beta/files/video-9988:download?alt=media"
      )
    ).toBe("video-9988");
    expect(
      extractGeminiFileId(
        "https://generativelanguage.googleapis.com/v1beta/files/img-001"
      )
    ).toBe("img-001");
    expect(extractGeminiFileId("v1_interaction_token")).toBeNull();
    expect(extractGeminiFileId("../etc/passwd")).toBeNull();
  });

  it("parses Gemini video durations and media MIME types accurately", () => {
    expect(parseGeminiDurationSeconds("10s")).toBe(10);
    expect(parseGeminiDurationSeconds("8.5s")).toBe(8.5);
    expect(parseGeminiDurationSeconds(15)).toBe(15);
    expect(inferGeminiMediaType("video/mp4; codecs=avc1")).toEqual({
      type: "video",
      mimeType: "video/mp4",
    });
    expect(inferGeminiMediaType("application/octet-stream", "clip.webm")).toEqual({
      type: "video",
      mimeType: "video/webm",
    });
    expect(inferGeminiMediaType("text/plain", "notes.txt")).toBeNull();
  });

  it("paginates GET /v1beta/files, filters images & videos, and maps states", async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      expect(headers["x-goog-api-key"]).toBe("test-gemini-key");

      if (url.includes("pageToken=page2")) {
        return new Response(
          JSON.stringify({
            files: [
              {
                name: "files/img-fashion-01",
                displayName: "Fashion Model 9x16.png",
                mimeType: "image/png",
                sizeBytes: "2048576",
                state: "ACTIVE",
                source: "GENERATED",
                createTime: "2026-12-16T10:00:00Z",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response(
        JSON.stringify({
          files: [
            {
              name: "files/vid-omni-01",
              displayName: "Runway Walk",
              mimeType: "video/mp4",
              sizeBytes: "10485760",
              state: "ACTIVE",
              source: "GENERATED",
              createTime: "2026-12-16T11:00:00Z",
              videoMetadata: { videoDuration: "8s" },
            },
            {
              name: "files/doc-ignore",
              displayName: "script.pdf",
              mimeType: "application/pdf",
              state: "ACTIVE",
              createTime: "2026-12-16T11:30:00Z",
            },
          ],
          nextPageToken: "page2",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const service = new GeminiMediaHistoryService(
      "test-gemini-key",
      undefined,
      mockFetch as unknown as typeof fetch
    );

    const res = await service.listFilesApiMedia({ deep: false });
    expect(res.pagesQueried).toBe(2);
    expect(res.items).toHaveLength(2);
    expect(res.items[0]?.rawId).toBe("files/vid-omni-01");
    expect(res.items[0]?.mediaKind).toBe("video");
    expect(res.items[0]?.durationSeconds).toBe(8);
    expect(res.items[1]?.rawId).toBe("files/img-fashion-01");
    expect(res.items[1]?.mediaKind).toBe("image");
  });

  it("extracts model outputs from stored Interactions while ignoring user input reference images and deduplicating projections", async () => {
    const sampleBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const b64 = bytesToBase64(sampleBytes);
    const userRefB64 = bytesToBase64(new Uint8Array([9, 9, 9, 9]));

    const mockFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          id: "v1_int_demo_99",
          model: "gemini-4-pro-image",
          status: "completed",
          created: "2026-12-16T12:00:00Z",
          output_image: {
            type: "image",
            mime_type: "image/png",
            data: b64,
          },
          steps: [
            {
              type: "user_input",
              content: [
                { type: "text", text: "Editorial full-body fashion look" },
                { type: "image", mime_type: "image/png", data: userRefB64 },
              ],
            },
            {
              type: "model_output",
              content: [
                { type: "image", mime_type: "image/png", data: b64 },
              ],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const service = new GeminiMediaHistoryService(
      "test-gemini-key",
      undefined,
      mockFetch as unknown as typeof fetch
    );

    const extracted = await service.getInteractionMediaById("v1_int_demo_99");
    expect(extracted).not.toBeNull();
    expect(extracted!.item.prompt).toBe("Editorial full-body fashion look");
    expect(extracted!.item.outputs).toHaveLength(1);
    expect(extracted!.payloads[0]?.base64Data).toBe(b64);

    const downloaded = await service.downloadMediaBytes({
      kind: "interaction",
      interactionId: "v1_int_demo_99",
      outputIndex: 0,
    });
    expect(Array.from(downloaded.bytes)).toEqual(Array.from(sampleBytes));
    expect(downloaded.mimeType).toBe("image/png");
  });

  it("strips x-goog-api-key when following cross-host CDN redirects and blocks untrusted SSRF redirects", async () => {
    const calls: Array<{ url: string; apiKeyHeader?: string }> = [];
    const safeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url, apiKeyHeader: headers["x-goog-api-key"] });

      if (url.startsWith("https://generativelanguage.googleapis.com/")) {
        return new Response(null, {
          status: 302,
          headers: {
            Location: "https://lh3.googleusercontent.com/signed-media/video.mp4",
          },
        });
      }
      return new Response(new Uint8Array([0, 0, 0, 24]), {
        status: 200,
        headers: { "Content-Type": "video/mp4" },
      });
    });

    const service = new GeminiMediaHistoryService(
      "secret-gemini-key",
      undefined,
      safeFetch as unknown as typeof fetch
    );
    const res = await service.fetchFileMediaResponse("files/vid-123");
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.apiKeyHeader).toBe("secret-gemini-key");
    expect(calls[1]?.apiKeyHeader).toBeUndefined();

    // Now verify malicious redirect is blocked
    const evilFetch = vi.fn(async () => {
      return new Response(null, {
        status: 302,
        headers: { Location: "https://evil.example.com/steal" },
      });
    });
    const evilService = new GeminiMediaHistoryService(
      "secret-gemini-key",
      undefined,
      evilFetch as unknown as typeof fetch
    );
    await expect(
      evilService.fetchFileMediaResponse("files/vid-123")
    ).rejects.toThrow(/Blocked disallowed Gemini media redirect host/);
  });
});

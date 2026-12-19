import { describe, expect, it, vi } from "vitest";
import { createJsonLocalDatabaseProvider } from "@/lib/db/json-local-provider";
import { createSqliteLocalProvider } from "@/lib/db/sqlite-local-provider";
import { JobService } from "@/lib/jobs/job-service";
import type { RuntimeContext } from "@/lib/platform/env";
import { GeminiVideoProvider } from "@/lib/providers/video/gemini-video-provider";
import { KlingVideoProvider } from "@/lib/providers/video/kling-video-provider";
import { isAllowedSocialMediaUrl } from "@/lib/security/ssrf";
import {
  buildRemoteOnlyAtlasModelRecords,
  buildRemoteOnlySocialVideoRecords,
  parseSocialBatchInput,
  scanSocialBatchUrls,
} from "@/lib/social/scanner";
import type { StorageProvider } from "@/lib/storage/types";

// Valid 1x1 PNG bytes for character reference fetch mock
const ONE_BY_ONE_PNG = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64"
  )
);

describe("Batch Social Media Scanner (TikTok, Facebook, Instagram) — Zero Storage Download", () => {
  it("parses multi-line batch inputs, deduplicates URLs, and preserves signed query parameters", () => {
    const urls = parseSocialBatchInput(`
      https://www.tiktok.com/@studio/video/7400000000000000001
      https://www.instagram.com/p/C9abcDEF123/?img_index=1
      https://www.tiktok.com/@studio/video/7400000000000000001
      https://video.xx.fbcdn.net/v/t42.1790-2/hd_clip.mp4?efg=eyJ2ZW5jb2RlX3RhZyI6InN2ZV9oZCJ9&oh=abc&oe=123
    `);
    expect(urls).toHaveLength(3);
    expect(urls[2]).toContain("oh=abc&oe=123");

    // Also supports @username shorthand and domain-without-scheme channel URLs
    const channelShorthands = parseSocialBatchInput(`
      @fashion_studio
      tiktok.com/@studio_dance?lang=vi-VN
    `);
    expect(channelShorthands).toEqual([
      "https://www.tiktok.com/@fashion_studio",
      "https://tiktok.com/@studio_dance?lang=vi-VN",
    ]);

    // Also supports JSON array dumps from TikTok Console Full-Channel Extractor & bare 19-digit IDs
    const fromChannelJson = parseSocialBatchInput(
      JSON.stringify([
        { id: "7523247020144889095", mediaType: "image", username: "fashion_studio" },
        { id: "7640818332056309012", url: "https://www.tiktok.com/@fashion_studio/photo/7640818332056309012" },
      ])
    );
    expect(fromChannelJson).toEqual([
      "https://www.tiktok.com/@fashion_studio/photo/7523247020144889095",
      "https://www.tiktok.com/@fashion_studio/photo/7640818332056309012",
    ]);
  });

  it("extracts ALL slides of a 19-digit TikTok photo carousel at full 2160x2880 unwatermarked JPEG even when www.tiktok.com returns HTTP 403 or /video/ URL", async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);

      // Simulate www.tiktok.com returning 403 on datacenter IP
      if (url.startsWith("https://www.tiktok.com/")) {
        return new Response("Forbidden", { status: 403 });
      }

      // Official TikTok aweme/v1/feed/ returning 4-slide photo carousel (`image_post_info.images`)
      if (url.includes("api16-normal-useast5.tiktokv.us/aweme/v1/feed/")) {
        const slides = [1, 2, 3, 4].map((n) => ({
          display_image: {
            width: 1200,
            height: 1600,
            url_list: [
              `https://p16-common-sign.tiktokcdn-us.com/slide_${n}~tplv-photomode-2k-shrink-v1:1200:0:q70.webp`,
              `https://p16-common-sign.tiktokcdn-us.com/slide_${n}~tplv-photomode-2k-shrink-v1:1200:0:q70.jpeg`,
            ],
          },
          owner_watermark_image: {
            width: 2160,
            height: 2880,
            url_list: [
              `https://p16-common-sign.tiktokcdn-us.com/slide_${n}~tplv-photomode-ow-skinny:wm.jpeg`,
            ],
          },
          thumbnail: {
            width: 2160,
            height: 2880,
            url_list: [
              `https://p16-common-sign.tiktokcdn-us.com/slide_${n}~tplv-photomode-image-v1:q70.webp`,
              `https://p16-common-sign.tiktokcdn-us.com/slide_${n}~tplv-photomode-image-v1:q70.jpeg`,
            ],
          },
        }));
        return new Response(
          JSON.stringify({
            status_code: 0,
            aweme_list: [
              {
                aweme_id: "7523247020144889095",
                desc: "Full 4-slide fashion set #lookbook",
                author: { unique_id: "fashion_studio" },
                image_post_info: { images: slides },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response("Not mocked", { status: 404 });
    }) as unknown as typeof fetch;

    // Note: User pasted /video/7523247020144889095 even though post is a 4-slide photo carousel!
    const res = await scanSocialBatchUrls(
      ["https://www.tiktok.com/@fashion_studio/video/7523247020144889095"],
      { fetchImpl: mockFetch }
    );

    expect(res.summary.succeededUrls).toBe(1);
    expect(res.images).toHaveLength(4);
    expect(res.videos).toHaveLength(0);
    expect(res.images.map((i) => i.externalCode)).toEqual([
      "TT-7523247020144889095-P01",
      "TT-7523247020144889095-P02",
      "TT-7523247020144889095-P03",
      "TT-7523247020144889095-P04",
    ]);
    for (let idx = 0; idx < 4; idx += 1) {
      // Must pick 2160x2880 unwatermarked JPEG (NOT webp and NOT ow-skinny watermark!)
      expect(res.images[idx].remoteFullUrl).toBe(
        `https://p16-common-sign.tiktokcdn-us.com/slide_${idx + 1}~tplv-photomode-image-v1:q70.jpeg`
      );
      expect(res.images[idx].width).toBe(2160);
      expect(res.images[idx].height).toBe(2880);
    }
  });

  it("scans an entire TikTok channel directly from @username or https://www.tiktok.com/@username across paginated creator/item_list, pinned embed posts, and mediaFilter", async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);

      // 1. Mobile profile HTML (`/@fashion_studio`) returning secUid + videoCount
      if (url === "https://www.tiktok.com/@fashion_studio") {
        const hydration = {
          __DEFAULT_SCOPE__: {
            "webapp.user-detail": {
              statusCode: 0,
              userInfo: {
                user: {
                  id: "7188927595554817025",
                  uniqueId: "fashion_studio",
                  secUid: "MS4wLjABAAAA_TEST_SEC_UID",
                  privateAccount: false,
                },
                stats: {
                  videoCount: 48,
                },
              },
            },
          },
        };
        return new Response(
          `<html><body><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(hydration)}</script></body></html>`,
          { status: 200, headers: { "Content-Type": "text/html" } }
        );
      }

      // 2. Public creator embed (`/embed/@fashion_studio`) including a pinned old post
      if (url === "https://www.tiktok.com/embed/@fashion_studio") {
        const frontity = {
          source: {
            data: {
              "/embed/@fashion_studio": {
                userInfo: { uniqueId: "fashion_studio", privateAccount: false },
                videoList: [{ id: "7500000000000000099" }],
              },
            },
          },
        };
        return new Response(
          `<html><body><script id="__FRONTITY_CONNECT_STATE__" type="application/json">${JSON.stringify(frontity)}</script></body></html>`,
          { status: 200, headers: { "Content-Type": "text/html" } }
        );
      }

      // 3. Paginated `/api/creator/item_list/` (page 1 -> page 2)
      if (url.includes("www.tiktok.com/api/creator/item_list/")) {
        const parsed = new URL(url);
        const cursor = Number(parsed.searchParams.get("cursor") ?? "0");
        if (cursor > 1790000000000) {
          // Page 1: 3-slide 4K photo carousel + 1 video post
          return new Response(
            JSON.stringify({
              statusCode: 0,
              hasMorePrevious: true,
              itemList: [
                {
                  id: "7719699223452667142",
                  createTime: 1790000100,
                  desc: "Channel 4K photo set #lookbook",
                  author: { uniqueId: "fashion_studio" },
                  imagePost: {
                    images: [1, 2, 3].map((n) => ({
                      imageWidth: 2160,
                      imageHeight: 3840,
                      imageURL: {
                        urlList: [
                          `https://p16-common-sign.tiktokcdn.com/tos-alisg-i-photomode-sg/ch_p1_s${n}~tplv-photomode-image.jpeg`,
                        ],
                      },
                    })),
                  },
                },
                {
                  id: "7717650399095835905",
                  createTime: 1790000000,
                  desc: "Channel dance motion #dance",
                  author: { uniqueId: "fashion_studio" },
                  video: {
                    width: 1080,
                    height: 1920,
                    duration: 15,
                    playAddr: "https://v16-webapp-prime.tiktok.com/cookie_gated.mp4",
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        // Page 2: another 2-slide 4K photo carousel, hasMorePrevious = false
        return new Response(
          JSON.stringify({
            statusCode: 0,
            hasMorePrevious: false,
            itemList: [
              {
                id: "7693008319820139797",
                createTime: 1789999000,
                desc: "Second 4K photo set #fashion",
                author: { uniqueId: "fashion_studio" },
                imagePost: {
                  images: [1, 2].map((n) => ({
                    imageWidth: 2160,
                    imageHeight: 3840,
                    imageURL: {
                      urlList: [
                        `https://p16-common-sign.tiktokcdn.com/tos-alisg-i-photomode-sg/ch_p2_s${n}~tplv-photomode-image.jpeg`,
                      ],
                    },
                  })),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      // 4. `aweme/v1/feed/` resolving cookie-free MP4 for video 7717650399095835905 & pinned photo 7500000000000000099
      if (url.includes("api16-normal-useast5.tiktokv.us/aweme/v1/feed/")) {
        const parsed = new URL(url);
        const awemeId = parsed.searchParams.get("aweme_id");
        if (awemeId === "7717650399095835905") {
          return new Response(
            JSON.stringify({
              status_code: 0,
              aweme_list: [
                {
                  aweme_id: "7717650399095835905",
                  desc: "Channel dance motion #dance",
                  author: { unique_id: "fashion_studio" },
                  video: {
                    width: 1080,
                    height: 1920,
                    duration: 15000,
                    origin_cover: {
                      url_list: ["https://p16-common-sign.tiktokcdn.com/dance_cover.jpeg"],
                    },
                    play_addr: {
                      url_list: [
                        "https://v16m-default.tiktokcdn-us.com/direct_cookie_free_1080p.mp4",
                      ],
                    },
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (awemeId === "7500000000000000099") {
          return new Response(
            JSON.stringify({
              status_code: 0,
              aweme_list: [
                {
                  aweme_id: "7500000000000000099",
                  desc: "Pinned 2-slide look #pinned",
                  author: { unique_id: "fashion_studio" },
                  image_post_info: {
                    images: [1, 2].map((n) => ({
                      thumbnail: {
                        width: 2160,
                        height: 2880,
                        url_list: [
                          `https://p16-common-sign.tiktokcdn-us.com/pinned_s${n}~tplv-photomode-image.jpeg`,
                        ],
                      },
                    })),
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
      }

      return new Response("Not mocked", { status: 404 });
    }) as unknown as typeof fetch;

    const fullChannel = await scanSocialBatchUrls("@fashion_studio", {
      fetchImpl: mockFetch,
      channelMaxPosts: 30,
    });

    expect(fullChannel.summary.succeededUrls).toBe(1);
    expect(fullChannel.reports[0].channelHandle).toBe("fashion_studio");
    expect(fullChannel.reports[0].channelPostsScanned).toBe(4);
    expect(fullChannel.reports[0].channelTotalPosts).toBe(48);
    // 2 pinned slides + 3 page-1 slides + 2 page-2 slides = 7 4K photo slides!
    expect(fullChannel.images).toHaveLength(7);
    // 1 cookie-free direct MP4 video (NOT cookie_gated.mp4!)
    expect(fullChannel.videos).toHaveLength(1);
    expect(fullChannel.videos[0].remoteVideoUrl).toBe(
      "https://v16m-default.tiktokcdn-us.com/direct_cookie_free_1080p.mp4"
    );

    // Verify `mediaFilter: "images_only"` skips video extraction completely
    const imagesOnly = await scanSocialBatchUrls(
      "https://www.tiktok.com/@fashion_studio?lang=vi-VN",
      {
        fetchImpl: mockFetch,
        mediaFilter: "images_only",
        channelMaxPosts: 30,
      }
    );
    expect(imagesOnly.images).toHaveLength(7);
    expect(imagesOnly.videos).toHaveLength(0);
  });

  it("enforces strict SSRF allowlist on social media URLs", () => {
    expect(
      isAllowedSocialMediaUrl("https://www.tiktok.com/@user/video/74123456789")
    ).toBe(true);
    expect(
      isAllowedSocialMediaUrl("https://v16-webapp-prime.tiktok.com/video/tos/hd.mp4")
    ).toBe(true);
    expect(
      isAllowedSocialMediaUrl("https://scontent.cdninstagram.com/v/t51.29350-15/model_1080.jpg")
    ).toBe(true);
    expect(
      isAllowedSocialMediaUrl("https://video.fsgn2-1.fna.fbcdn.net/o1/v/t2/f2/m69/reel_hd.mp4")
    ).toBe(true);

    // Block HTTP, private IPs, credentials, and lookalike domains
    expect(
      isAllowedSocialMediaUrl("http://www.tiktok.com/@user/video/74123456789")
    ).toBe(false);
    expect(
      isAllowedSocialMediaUrl("https://169.254.169.254/latest/meta-data/")
    ).toBe(false);
    expect(
      isAllowedSocialMediaUrl("https://user:pass@www.instagram.com/p/abc")
    ).toBe(false);
    expect(
      isAllowedSocialMediaUrl("https://evil-attacker.example.com/tiktok.com.mp4")
    ).toBe(false);
  });

  it("extracts highest-resolution images & HD videos across TikTok, Instagram, and Facebook with zero binary downloads", async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);

      // 1. TikTok Photo Carousel with low-res shrink vs full 1080x1440 original URLs
      if (url.includes("tiktok.com/@fashion/photo/740001")) {
        const hydration = {
          __DEFAULT_SCOPE__: {
            "webapp.video-detail": {
              itemInfo: {
                itemStruct: {
                  id: "740001",
                  desc: "Summer lookbook #ootd #editorial",
                  author: { uniqueId: "fashion_muse" },
                  imagePost: {
                    images: [
                      {
                        imageWidth: 1080,
                        imageHeight: 1440,
                        imageURL: {
                          urlList: [
                            "https://p16-sign-sg.tiktokcdn.com/tos-alisg-i-photomode/slide1_shrink_300x300.webp",
                            "https://p16-sign-sg.tiktokcdn.com/tos-alisg-i-photomode/slide1_full_1080x1440.jpeg",
                          ],
                        },
                      },
                      {
                        imageWidth: 1080,
                        imageHeight: 1440,
                        imageURL: {
                          urlList: [
                            "https://p16-sign-sg.tiktokcdn.com/tos-alisg-i-photomode/slide2_full_1080x1440.jpeg",
                          ],
                        },
                      },
                    ],
                  },
                },
              },
            },
          },
        };
        return new Response(
          `<html><body><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(hydration)}</script></body></html>`,
          { status: 200, headers: { "Content-Type": "text/html" } }
        );
      }

      // 2. TikTok Video with 540p vs 1080p bitrateInfo streams
      if (url.includes("tiktok.com/@dancer/video/740002")) {
        const hydration = {
          __DEFAULT_SCOPE__: {
            "webapp.video-detail": {
              itemInfo: {
                itemStruct: {
                  id: "740002",
                  desc: "Runway walk motion #runway",
                  author: { uniqueId: "dancer_pro" },
                  video: {
                    width: 576,
                    height: 1024,
                    duration: 12,
                    originCover: "https://p16-sign-sg.tiktokcdn.com/origin_cover_1080.jpeg",
                    bitrateInfo: [
                      {
                        GearName: "normal_540",
                        Bitrate: 650000,
                        PlayAddr: {
                          Width: 576,
                          Height: 1024,
                          UrlList: ["https://v16-webapp.tiktok.com/video_540p.mp4"],
                        },
                      },
                      {
                        GearName: "adapt_lowest_1080_1",
                        Bitrate: 2400000,
                        PlayAddr: {
                          Width: 1080,
                          Height: 1920,
                          UrlList: ["https://v16-webapp.tiktok.com/video_1080p_hd.mp4"],
                        },
                      },
                    ],
                  },
                },
              },
            },
          },
        };
        return new Response(
          `<html><body><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(hydration)}</script></body></html>`,
          { status: 200, headers: { "Content-Type": "text/html" } }
        );
      }

      // 3. Instagram Carousel (/p/IGCODE1/embed/captioned/) with 640p vs 1080p display_resources + video slide
      if (url.includes("instagram.com/p/IGCODE1/embed/captioned")) {
        const embedPayload = {
          shortcode_media: {
            owner: { username: "ig_couture" },
            edge_media_to_caption: {
              edges: [{ node: { text: "Couture studio #luxury" } }],
            },
            edge_sidecar_to_children: {
              edges: [
                {
                  node: {
                    is_video: false,
                    display_resources: [
                      {
                        src: "https://scontent.cdninstagram.com/ig_photo_640.jpg",
                        config_width: 640,
                        config_height: 800,
                      },
                      {
                        src: "https://scontent.cdninstagram.com/ig_photo_1440_max.jpg",
                        config_width: 1440,
                        config_height: 1800,
                      },
                    ],
                  },
                },
                {
                  node: {
                    is_video: true,
                    video_duration: 9.5,
                    video_url: "https://scontent.cdninstagram.com/ig_reel_1080p.mp4?efg=hd",
                    display_resources: [
                      {
                        src: "https://scontent.cdninstagram.com/ig_reel_cover_1080.jpg",
                        config_width: 1080,
                        config_height: 1920,
                      },
                    ],
                  },
                },
              ],
            },
          },
        };
        return new Response(
          `<html><body><script>window.__additionalDataLoaded('extra', ${JSON.stringify(embedPayload)});</script></body></html>`,
          { status: 200, headers: { "Content-Type": "text/html" } }
        );
      }

      // 4. Facebook Reel with SD vs HD Relay fields
      if (url.includes("facebook.com/reel/99887766")) {
        const html = `
          <html>
            <head>
              <meta property="og:title" content="Facebook Streetwear Walk" />
              <meta property="og:image" content="https://scontent.xx.fbcdn.net/fb_cover_hd.jpg?oe=1&amp;oh=2" />
            </head>
            <body>
              <script>
                {"browser_native_sd_url":"https:\\/\\/video.xx.fbcdn.net\\/fb_reel_480p.mp4","browser_native_hd_url":"https:\\/\\/video.xx.fbcdn.net\\/fb_reel_1080p_hd.mp4?oe=1\\u0026oh=2","playable_duration_in_ms":14200}
              </script>
            </body>
          </html>
        `;
        return new Response(html, {
          status: 200,
          headers: { "Content-Type": "text/html" },
        });
      }

      return new Response("Not found", { status: 404 });
    }) as unknown as typeof fetch;

    const batch = await scanSocialBatchUrls(
      [
        "https://www.tiktok.com/@fashion/photo/740001",
        "https://www.tiktok.com/@dancer/video/740002",
        "https://www.instagram.com/p/IGCODE1/",
        "https://www.facebook.com/reel/99887766",
      ],
      { fetchImpl: mockFetch }
    );

    expect(batch.summary.succeededUrls).toBe(4);
    expect(batch.summary.extractedImages).toBe(3); // 2 TikTok photos + 1 Instagram carousel photo
    expect(batch.summary.extractedVideos).toBe(3); // 1 TikTok HD video + 1 IG video + 1 FB HD reel

    // Verify highest-res selection on every platform
    expect(batch.images[0].remoteFullUrl).toBe(
      "https://p16-sign-sg.tiktokcdn.com/tos-alisg-i-photomode/slide1_full_1080x1440.jpeg"
    );
    const igImg = batch.images.find((i) => i.platform === "instagram");
    expect(igImg?.remoteFullUrl).toBe(
      "https://scontent.cdninstagram.com/ig_photo_1440_max.jpg"
    );
    expect(igImg?.width).toBe(1440);

    const ttVid = batch.videos.find((v) => v.platform === "tiktok");
    expect(ttVid?.remoteVideoUrl).toBe(
      "https://v16-webapp.tiktok.com/video_1080p_hd.mp4"
    );
    expect(ttVid?.width).toBe(1080);
    expect(ttVid?.height).toBe(1920);

    const fbVid = batch.videos.find((v) => v.platform === "facebook");
    expect(fbVid?.remoteVideoUrl).toBe(
      "https://video.xx.fbcdn.net/fb_reel_1080p_hd.mp4?oe=1&oh=2"
    );
    expect(fbVid?.durationSeconds).toBe(14);

    // Verify ZERO binary storage keys on built records
    const atlasRecords = buildRemoteOnlyAtlasModelRecords(batch.images);
    for (const rec of atlasRecords) {
      expect(rec.atlasKind).toBe("model");
      expect(rec.mirrorStatus).toBe("remote_only");
      expect(rec.storageThumbKey).toBeNull();
      expect(rec.storageFullKey).toBeNull();
      expect(["tiktok", "instagram"]).toContain(rec.sourceName);
    }

    const videoRecords = buildRemoteOnlySocialVideoRecords("user-1", batch.videos);
    expect(videoRecords).toHaveLength(3);
  });

  it("persists and filters model images & motion videos by source across SQLite and JsonLocal DB providers", async () => {
    for (const createProvider of [
      () => createSqliteLocalProvider(":memory:"),
      () => createJsonLocalDatabaseProvider(":memory:"),
    ]) {
      const db = await createProvider();
      await db.createUser({
        id: "u1",
        email: "creator@studio.local",
        name: "Creator",
        role: "admin",
        passwordHash: "hash",
      });

      // Insert 1 PoseAtlas model + 1 TikTok model + 1 Instagram model
      await db.upsertAtlasAssets([
        {
          id: "model:pose_001",
          atlasKind: "model",
          externalCode: "POSE-001",
          title: "PoseAtlas Model",
          subtitle: "",
          category: "editorial",
          subCategory: "",
          genderPresentation: "unspecified",
          hairKey: "",
          hairStyle: "",
          colorKey: "",
          materialKey: "",
          seasonKey: "",
          styleTags: [],
          poseAction: "",
          angles: [],
          names: {},
          width: 1024,
          height: 1536,
          expectedBytes: null,
          remoteThumbUrl: "https://hruiccc.github.io/RuiC-PoseAtlas/thumb.png",
          remoteFullUrl: "https://hruiccc.github.io/RuiC-PoseAtlas/full.png",
          storageThumbKey: null,
          storageFullKey: null,
          mirrorStatus: "remote_only",
          sourceName: "RuiC-PoseAtlas",
          license: "CC0",
          sourceUrl: "",
          rawMetadata: {},
        },
        ...buildRemoteOnlyAtlasModelRecords([
          {
            platform: "tiktok",
            externalCode: "TT-991",
            title: "TikTok Street Style",
            subtitle: "@tt",
            authorHandle: "tt",
            sourcePostUrl: "https://www.tiktok.com/@tt/photo/991",
            remoteFullUrl: "https://p16-sign-sg.tiktokcdn.com/full.jpeg",
            remoteThumbUrl: "https://p16-sign-sg.tiktokcdn.com/full.jpeg",
            width: 1080,
            height: 1440,
            tags: ["street"],
          },
          {
            platform: "instagram",
            externalCode: "IG-772",
            title: "IG Runway Look",
            subtitle: "@ig",
            authorHandle: "ig",
            sourcePostUrl: "https://www.instagram.com/p/IG772/",
            remoteFullUrl: "https://scontent.cdninstagram.com/ig_full.jpg",
            remoteThumbUrl: "https://scontent.cdninstagram.com/ig_full.jpg",
            width: 1440,
            height: 1800,
            tags: ["runway"],
          },
        ]),
      ]);

      const ttOnly = await db.queryAtlasAssets({
        kind: "model",
        sourceName: "tiktok",
      });
      expect(ttOnly.total).toBe(1);
      expect(ttOnly.items[0].externalCode).toBe("TT-991");

      const summary = await db.getAtlasSummary();
      expect(summary.modelBySource?.["RuiC-PoseAtlas"]).toBe(1);
      expect(summary.modelBySource?.["tiktok"]).toBe(1);
      expect(summary.modelBySource?.["instagram"]).toBe(1);

      // Attempting to delete PoseAtlas item via deleteSocialAtlasAssets MUST be blocked!
      const blockedDelete = await db.deleteSocialAtlasAssets(["model:pose_001"]);
      expect(blockedDelete).toBe(0);
      const allowedDelete = await db.deleteSocialAtlasAssets([
        "model:social:tiktok:TT-991",
      ]);
      expect(allowedDelete).toBe(1);

      // Social videos CRUD by platform
      await db.upsertSocialVideos(
        buildRemoteOnlySocialVideoRecords("u1", [
          {
            platform: "tiktok",
            externalCode: "TT-VID-1",
            title: "TikTok Dance",
            authorHandle: "dancer",
            sourcePostUrl: "https://www.tiktok.com/@dancer/video/1",
            remoteVideoUrl: "https://v16-webapp.tiktok.com/dance_1080.mp4",
            remoteThumbUrl: "https://p16-sign-sg.tiktokcdn.com/dance.jpg",
            mimeType: "video/mp4",
            width: 1080,
            height: 1920,
            durationSeconds: 10,
            tags: ["dance"],
            qualityLabel: "1080p HD",
          },
          {
            platform: "facebook",
            externalCode: "FB-VID-2",
            title: "FB Catwalk",
            authorHandle: "fb_fashion",
            sourcePostUrl: "https://www.facebook.com/reel/2",
            remoteVideoUrl: "https://video.xx.fbcdn.net/catwalk_hd.mp4",
            remoteThumbUrl: null,
            mimeType: "video/mp4",
            width: 1080,
            height: 1920,
            durationSeconds: 15,
            tags: ["catwalk"],
            qualityLabel: "HD Original",
          },
        ])
      );

      const vidSummary = await db.getSocialVideoSummary("u1");
      expect(vidSummary.total).toBe(2);
      expect(vidSummary.byPlatform.tiktok).toBe(1);
      expect(vidSummary.byPlatform.facebook).toBe(1);

      const fbOnly = await db.querySocialVideos({
        userId: "u1",
        platform: "facebook",
      });
      expect(fbOnly.total).toBe(1);
      expect(fbOnly.items[0].externalCode).toBe("FB-VID-2");
    }
  });
});

describe("Motion Control (Social Reference Video + Character Reference Image)", () => {
  it("submits Kling Motion Control via modern /motion-control/{slug} and falls back cleanly to /v1/videos/motion-control on 404", async () => {
    const calls: Array<{ url: string; method: string; body?: Record<string, unknown> }> =
      [];

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method, body });

      // Simulate gateway returning 404 on /motion-control/kling-4.0 and accepting /v1/videos/motion-control
      if (url.endsWith("/motion-control/kling-4.0") && method === "POST") {
        return new Response(JSON.stringify({ message: "Route not enabled" }), {
          status: 404,
        });
      }
      if (url.endsWith("/v1/videos/motion-control") && method === "POST") {
        return new Response(
          JSON.stringify({
            code: 0,
            data: { task_id: "mc_998877", task_status: "submitted" },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/v1/videos/motion-control/mc_998877") && method === "GET") {
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              task_id: "mc_998877",
              task_status: "succeed",
              task_result: {
                videos: [
                  {
                    id: "vid_1",
                    url: "https://cdn.klingai.com/out/motion_result.mp4",
                    duration: "12",
                  },
                ],
              },
            },
          }),
          { status: 200 }
        );
      }
      return new Response("Unexpected call", { status: 500 });
    }) as unknown as typeof fetch;

    const provider = new KlingVideoProvider(
      "https://api-singapore.klingai.com",
      { apiKey: "kling-bearer-test-key" },
      mockFetch
    );

    const submitted = await provider.submitVideoTask({
      model: "kling-4.0",
      mode: "motion_control",
      prompt: "Editorial model performing runway walk motion",
      firstFrameUrl: "data:image/png;base64,iVBORw0KGgo=",
      motionVideoUrl: "https://ai-model-video-studio.vercel.app/api/social/stream?token=signed",
      characterOrientation: "video",
      keepOriginalSound: true,
      aspectRatio: "9:16",
      resolution: "1080p",
      durationSeconds: 12,
    });

    expect(submitted.taskId).toBe("mc:mc_998877");
    expect(calls[0].url).toContain("/motion-control/kling-4.0");
    expect(calls[1].url).toContain("/v1/videos/motion-control");
    expect(calls[1].body).toMatchObject({
      model_name: "kling-v3",
      image_url: "iVBORw0KGgo=",
      video_url: "https://ai-model-video-studio.vercel.app/api/social/stream?token=signed",
      character_orientation: "video",
      keep_original_sound: "yes",
    });

    const polled = await provider.queryVideoTask("motion_control", submitted.taskId);
    expect(polled.status).toBe("completed");
    expect(polled.videoUrl).toBe("https://cdn.klingai.com/out/motion_result.mp4");
    expect(polled.durationSeconds).toBe(12);
  });

  it("submits Gemini Omni 1.2 Flash Motion Control by uploading social motion video ephemerally to Gemini Files API", async () => {
    let interactionBody: Record<string, unknown> | null = null;

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "https://v16-webapp.tiktok.com/motion_ref_1080p.mp4") {
        return new Response(new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]), {
          status: 200,
          headers: { "Content-Type": "video/mp4" },
        });
      }
      if (url.endsWith("/upload/v1beta/files")) {
        return new Response("", {
          status: 200,
          headers: {
            "x-goog-upload-url":
              "https://generativelanguage.googleapis.com/upload/v1beta/files?upload_id=up_123",
          },
        });
      }
      if (url.includes("upload_id=up_123")) {
        return new Response(
          JSON.stringify({
            file: {
              name: "files/social_motion_abc",
              uri: "https://generativelanguage.googleapis.com/v1beta/files/social_motion_abc",
              state: "ACTIVE",
              mimeType: "video/mp4",
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/v1beta/interactions")) {
        interactionBody = JSON.parse(String(init?.body ?? "{}"));
        return new Response(
          JSON.stringify({
            id: "v1_omni_mc_1",
            status: "completed",
            output_video: {
              type: "video",
              uri: "https://generativelanguage.googleapis.com/v1beta/files/out_mc_999",
              mime_type: "video/mp4",
            },
          }),
          { status: 200 }
        );
      }
      return new Response("Unexpected URL: " + url, { status: 500 });
    }) as unknown as typeof fetch;

    const gemini = new GeminiVideoProvider(
      "gem-test-key",
      "https://generativelanguage.googleapis.com",
      mockFetch
    );

    const res = await gemini.submitVideoTask({
      model: "gemini-omni-1.2-flash",
      mode: "motion_control",
      prompt: "Luxury evening gown studio lighting",
      firstFrameUrl: `data:image/png;base64,${Buffer.from(ONE_BY_ONE_PNG).toString("base64")}`,
      motionVideoUrl: "https://v16-webapp.tiktok.com/motion_ref_1080p.mp4",
      motionVideoPlatform: "tiktok",
      characterOrientation: "video",
      aspectRatio: "9:16",
      resolution: "720p",
      durationSeconds: 10,
    });

    expect(res.taskId).toBe("gem_file:out_mc_999|v1_omni_mc_1");
    expect(interactionBody).not.toBeNull();
    const inputArr = (interactionBody!.input ?? []) as Array<Record<string, unknown>>;
    expect(inputArr.some((p) => p.type === "image")).toBe(true);
    expect(
      inputArr.some(
        (p) =>
          p.type === "video" &&
          p.uri ===
            "https://generativelanguage.googleapis.com/v1beta/files/social_motion_abc"
      )
    ).toBe(true);
  });

  it("runs JobService Motion Control using a scanned Instagram character image + scanned TikTok motion video with zero storage writes for social inputs", async () => {
    const db = await createSqliteLocalProvider(":memory:");
    await db.createUser({
      id: "u_mc",
      email: "mc@studio.local",
      name: "MC User",
      role: "admin",
      passwordHash: "hash",
    });

    await db.upsertAtlasAssets(
      buildRemoteOnlyAtlasModelRecords([
        {
          platform: "instagram",
          externalCode: "IG-CHAR-1",
          title: "IG Character",
          subtitle: "@ig_char",
          authorHandle: "ig_char",
          sourcePostUrl: "https://www.instagram.com/p/IGCHAR1/",
          remoteFullUrl: "https://scontent.cdninstagram.com/char_hd.png",
          remoteThumbUrl: "https://scontent.cdninstagram.com/char_hd.png",
          width: 1080,
          height: 1920,
          tags: [],
        },
      ])
    );

    await db.upsertSocialVideos(
      buildRemoteOnlySocialVideoRecords("u_mc", [
        {
          platform: "tiktok",
          externalCode: "TT-DANCE-9",
          title: "TikTok Choreography",
          authorHandle: "tt_choreo",
          sourcePostUrl: "https://www.tiktok.com/@tt_choreo/video/9",
          remoteVideoUrl: "https://v16-webapp.tiktok.com/choreo_1080p.mp4",
          remoteThumbUrl: null,
          mimeType: "video/mp4",
          width: 1080,
          height: 1920,
          durationSeconds: 11,
          tags: [],
          qualityLabel: "1080p HD",
        },
      ])
    );

    const putObjectSpy = vi.fn(async (inp: { key: string }) => ({
      key: inp.key,
      size: 0,
    }));
    const storage: StorageProvider = {
      name: "local-fs",
      putObject: putObjectSpy,
      getObject: async () => null,
      deleteObject: async () => undefined,
      getSignedReadUrl: async (k) => `/api/media/${k}`,
      getExternalProviderReadUrl: async (k) => `https://ai-model-video-studio.vercel.app/api/media/${k}`,
      healthCheck: async () => ({ ok: true, latencyMs: 1 }),
    };

    const submitSpy = vi.fn(async () => ({
      taskId: "v4:mc_task_001",
      rawStatus: "submitted",
    }));

    const ctx: RuntimeContext = {
      runtime: "node",
      bindings: {},
      env: {
        appEnv: "production",
        appUrl: "https://ai-model-video-studio.vercel.app",
        authSecret: "super-secret-production-token-1234567890",
        authSecretConfigured: true,
        adminEmail: "mc@studio.local",
        geminiApiBaseUrl: "https://generativelanguage.googleapis.com",
        geminiImageModel: "gemini-3-pro-image",
        geminiTextModel: "gemini-3.1-flash-lite",
        klingApiBaseUrl: "https://api-singapore.klingai.com",
        klingApiKey: "kling-key",
        klingVideoModel: "kling-4.0",
        klingImageModel: "kling-image-4.0",
        klingEnableWebhook: false,
        storageProvider: "local-fs",
        storageBucket: "studio",
        storageRegion: "auto",
        netlifyBlobsContextConfigured: false,
        requireExternalPersistence: false,
        maxImageCount: 10,
        maxVideoCount: 4,
        maxConcurrentImageJobs: 3,
        maxConcurrentVideoJobs: 2,
        jobPollIntervalMs: 10_000,
        jobMaxRetries: 1,
        maxUploadSizeMb: 20,
        atlasDevRemoteFallback: false,
      },
    };

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://scontent.cdninstagram.com/char_hd.png") {
        return new Response(ONE_BY_ONE_PNG, {
          status: 200,
          headers: { "Content-Type": "image/png" },
        });
      }
      return new Response("Not found", { status: 404 });
    }) as unknown as typeof fetch;

    const jobService = new JobService(ctx, db, storage, {
      fetchImpl: mockFetch,
      videoProvider: {
        name: "kling",
        submitVideoTask: submitSpy,
        queryVideoTask: async () => ({
          taskId: "v4:mc_task_001",
          status: "processing",
          rawStatus: "processing",
        }),
        parseWebhookPayload: () => null,
        testConnection: async () => ({ configured: true, ok: true, latencyMs: 1, message: "ok" }),
      },
    });

    const created = await jobService.createVideoJob({
      userId: "u_mc",
      mode: "motion_control",
      model: "kling-4.0",
      prompt: "Runway motion transfer",
      characterReferenceRef: "atlas:model:social:instagram:IG-CHAR-1",
      motionSocialVideoId: "socvid:tiktok:TT-DANCE-9",
      characterOrientation: "video",
      keepOriginalSound: true,
      aspectRatio: "9:16",
      resolution: "1080p",
      durationSeconds: 11,
      outputCount: 1,
    });

    await jobService.submitVideoJob(created.job.id);

    // Zero storage writes occurred for the scanned social inputs!
    expect(putObjectSpy).not.toHaveBeenCalled();
    expect(submitSpy).toHaveBeenCalledTimes(1);
    const sentReq = (submitSpy.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(sentReq.mode).toBe("motion_control");
    expect(String(sentReq.motionVideoUrl)).toContain(
      "https://ai-model-video-studio.vercel.app/api/social/stream?token="
    );
    expect(sentReq.characterOrientation).toBe("video");
    expect(sentReq.keepOriginalSound).toBe(true);
  });
});

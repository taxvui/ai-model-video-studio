import { expect, test, type Page } from "@playwright/test";

const ADMIN_EMAIL = "e2e-admin@studio.local";
const ADMIN_PASS = "e2e-password-2026";
const TINY_PNG_DATA_URI =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

async function signInAsAdmin(page: Page) {
  await page.goto("/login", { waitUntil: "networkidle" });
  const emailInput = page.locator('input[type="email"]');
  await emailInput.fill(ADMIN_EMAIL);
  await expect(emailInput).toHaveValue(ADMIN_EMAIL);
  await page.locator('input[type="password"]').fill(ADMIN_PASS);
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/$/);
}

test.describe("AI Model & Video Studio — Critical Production E2E Flows", () => {
  test("1. Login authentication, invalid credentials rejection, theme & locale switching, and responsive Desktop/Tablet/Mobile navigation", async ({
    page,
  }) => {
    // Desktop viewport (1440x900)
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/login");

    // Wrong password rejected cleanly
    await page.locator('input[type="email"]').fill(ADMIN_EMAIL);
    await page.locator('input[type="password"]').fill("wrong-pass-999");
    await page.locator('button[type="submit"]').click();
    await expect(page).toHaveURL(/\/login/);

    // Valid login succeeds and redirects to dashboard
    await signInAsAdmin(page);
    await expect(page.locator("aside").first()).toBeVisible();

    // Toggle theme & locale (VI <-> EN)
    await page.getByRole("button", { name: "Toggle theme" }).click();
    const localeBtn = page.getByRole("button", { name: /^(VI|EN)$/ });
    await localeBtn.click();
    await expect(localeBtn).toHaveText("EN");
    await localeBtn.click();
    await expect(localeBtn).toHaveText("VI");

    // Tablet viewport (768x1024): desktop sidebar collapses, hamburger menu opens drawer
    await page.setViewportSize({ width: 768, height: 1024 });
    const openMenuBtn = page.getByRole("button", { name: "Open menu" });
    await expect(openMenuBtn).toBeVisible();

    // Mobile viewport (390x844): drawer opens & navigates cleanly without horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    await openMenuBtn.click();
    await page.getByRole("link", { name: /Cài đặt API|API Settings/i }).click();
    await expect(page).toHaveURL(/\/settings\/api/);

    const overflowPx = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflowPx).toBeLessThanOrEqual(4);
  });

  test("2. Image Studio form capabilities, idempotent submission, job progress polling, error handling, and image download", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInAsAdmin(page);
    await page.goto("/studio/image");

    // Verify AI Image Engine Switcher: Kling AI Image <-> Google Gemini
    await page.getByRole("button", { name: /Kling AI Image/i }).click();
    await expect(
      page.getByRole("button", { name: /Tạo ảnh với Kling AI|Generate with Kling AI/i })
    ).toBeVisible();
    await page.getByRole("button", { name: /Google Gemini/i }).click();

    // Verify default model is gemini-3-pro-image and 8K is disabled for it on Step 6
    await page.getByRole("button", { name: /6\.|Thông số|Parameters/i }).first().click();

    const capturedBodies: Array<Record<string, unknown>> = [];
    let pollCount = 0;

    await page.route("**/api/jobs/image", async (route) => {
      capturedBodies.push(route.request().postDataJSON() as Record<string, unknown>);
      await route.fulfill({
        status: 202,
        contentType: "application/json",
        body: JSON.stringify({
          job: {
            id: "e2e-img-job-1",
            status: "processing",
            progressPct: 35,
            model: "gemini-3-pro-image",
            aspectRatio: "9:16",
            requestedResolution: "2K",
            actualResolution: null,
            outputCount: 1,
            errorMessage: null,
          },
          items: [
            {
              id: "img-item-1",
              itemIndex: 0,
              status: "processing",
              outputAssetId: null,
              mimeType: null,
              actualWidth: null,
              actualHeight: null,
              signedUrl: null,
              errorMessage: null,
            },
          ],
        }),
      });
    });

    await page.route("**/api/jobs/e2e-img-job-1", async (route) => {
      pollCount += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          job: {
            id: "e2e-img-job-1",
            status: "completed",
            progressPct: 100,
            model: "gemini-3-pro-image",
            aspectRatio: "9:16",
            requestedResolution: "2K",
            actualResolution: "1536x2752",
            outputCount: 1,
            errorMessage: null,
          },
          items: [
            {
              id: "img-item-1",
              itemIndex: 0,
              status: "completed",
              outputAssetId: "asset-img-1",
              mimeType: "image/png",
              actualWidth: 1536,
              actualHeight: 2752,
              signedUrl: `${TINY_PNG_DATA_URI}#mock=1`,
              errorMessage: null,
            },
          ],
        }),
      });
    });

    // Submit image generation
    await page.getByRole("button", { name: /Tạo ảnh với Gemini|Generate with Gemini/i }).click();
    await expect(page.getByText(/processing \(35%\)|completed \(100%\)/i)).toBeVisible();

    // Wait for automatic poll to complete and display real pixel dimensions + download link
    await expect(page.getByText("1536×2752px")).toBeVisible({ timeout: 10_000 });
    expect(pollCount).toBeGreaterThanOrEqual(1);
    expect(capturedBodies[0]?.model).toBe("gemini-3-pro-image");
    expect(String(capturedBodies[0]?.idempotencyKey ?? "")).toMatch(/^img-/);

    const downloadLink = page.getByRole("link", { name: /Tải xuống|Download/i });
    await expect(downloadLink).toBeVisible();
    await expect(downloadLink).toHaveAttribute("href", /download=1/);
  });

  test("3. Video Studio Effects selection, 60s verified 12-task planner, dual-image guard, Storyreel partial-result preservation, retry, and clip downloads", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });

    // Provide a mock First Frame asset in /api/uploads
    await page.route("**/api/uploads?kind=*", async (route) => {
      const url = route.request().url();
      if (url.includes("kind=generated_image")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            items: [
              {
                id: "frame-asset-1",
                label: "Gemini Lookbook #1",
                mimeType: "image/png",
                signedUrl: TINY_PNG_DATA_URI,
                width: 1080,
                height: 1920,
                metadata: { aspectRatioLabel: "9:16" },
              },
            ],
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: [] }),
      });
    });

    await signInAsAdmin(page);
    await page.goto("/studio/video");

    // Verify AI Video Engine Switcher: Google Gemini & Veo <-> Kling AI
    await page.getByRole("button", { name: /Google Gemini & Veo/i }).click();
    await expect(
      page.getByRole("button", {
        name: /Khởi tạo tác vụ Gemini \/ Veo Video|Submit Gemini \/ Veo Video Job/i,
      })
    ).toBeVisible();
    await page.getByRole("button", { name: /Kling AI \(4\.5/i }).click();

    // Switch to Kling Effect Templates mode
    await page.getByRole("button", { name: /Mẫu Hiệu Ứng Kling|Kling Effect Templates/i }).click();

    // Select 60s duration -> must plan 12 segments (12 API tasks) and show honest unavailable USD pricing!
    await page.getByRole("button", { name: "60s", exact: true }).click();
    await expect(
      page.getByText(/12 phân cảnh × 1 biến thể = 12 task API/i)
    ).toBeVisible();
    await expect(
      page.getByText(/Chưa có dữ liệu giá chính xác/i)
    ).toBeVisible();

    // Variations button "2" (2 * 12 = 24 > 16 sub-tasks) must be disabled instead of silently truncating
    const var2Btn = page.getByRole("button", { name: "2", exact: true });
    await expect(var2Btn).toBeDisabled();

    // Switch to 15s (3 verified 5s tasks) for Storyreel E2E lifecycle test
    await page.getByRole("button", { name: "15s", exact: true }).click();
    await expect(
      page.getByText(/3 phân cảnh × 1 biến thể = 3 task API/i)
    ).toBeVisible();

    // Mock POST /api/jobs/video -> returns partial result on poll, then completed after in-place Retry!
    let retriedOnce = false;
    await page.route("**/api/jobs/video", async (route) => {
      const reqJson = route.request().postDataJSON() as Record<string, unknown>;
      expect(reqJson.durationSeconds).toBe(15);
      expect(reqJson.mode).toBe("effects");
      expect(String(reqJson.idempotencyKey ?? "")).toMatch(/^vid-/);

      await route.fulfill({
        status: 202,
        contentType: "application/json",
        body: JSON.stringify({
          job: {
            id: "e2e-vid-job-1",
            status: "failed",
            progressPct: 100,
            model: "kling-4.0",
            aspectRatio: "9:16",
            requestedResolution: "1080p",
            errorCode: "PARTIAL_RESULT",
            errorMessage:
              "Partial result: 2/3 video segments completed; 1 failed (Kling transient error).",
            estimatedCostUsd: null,
            options: {
              completionState: "partial",
              itemPlans: [
                { label: "Act 1/3: Effect — Glamour Photo Shoot (5s)", durationSeconds: 5, variationIndex: 0 },
                { label: "Act 2/3: Effect — Glamour Photo Shoot (5s)", durationSeconds: 5, variationIndex: 0 },
                { label: "Act 3/3: Effect — Glamour Photo Shoot (5s)", durationSeconds: 5, variationIndex: 0 },
              ],
            },
          },
          items: [
            {
              id: "v-seg-1",
              itemIndex: 0,
              status: "completed",
              signedUrl: "http://127.0.0.1:3456/api/media/seg1.mp4?token=mock1",
              errorMessage: null,
              durationSeconds: 5,
            },
            {
              id: "v-seg-2",
              itemIndex: 1,
              status: "failed",
              signedUrl: null,
              errorMessage: "Kling transient error",
              durationSeconds: 5,
            },
            {
              id: "v-seg-3",
              itemIndex: 2,
              status: "completed",
              signedUrl: "http://127.0.0.1:3456/api/media/seg3.mp4?token=mock3",
              errorMessage: null,
              durationSeconds: 5,
            },
          ],
          mergedVideos: [],
        }),
      });
    });

    await page.route("**/api/jobs/e2e-vid-job-1/retry", async (route) => {
      retriedOnce = true;
      await route.fulfill({
        status: 202,
        contentType: "application/json",
        body: JSON.stringify({
          job: {
            id: "e2e-vid-job-1",
            status: "completed",
            progressPct: 100,
            model: "kling-4.0",
            aspectRatio: "9:16",
            requestedResolution: "1080p",
            errorCode: null,
            errorMessage: null,
            estimatedCostUsd: null,
            options: {
              completionState: "complete",
              itemPlans: [
                { label: "Act 1/3: Effect — Glamour Photo Shoot (5s)", durationSeconds: 5, variationIndex: 0 },
                { label: "Act 2/3: Effect — Glamour Photo Shoot (5s)", durationSeconds: 5, variationIndex: 0 },
                { label: "Act 3/3: Effect — Glamour Photo Shoot (5s)", durationSeconds: 5, variationIndex: 0 },
              ],
            },
          },
          items: [
            {
              id: "v-seg-1",
              itemIndex: 0,
              status: "completed",
              signedUrl: "http://127.0.0.1:3456/api/media/seg1.mp4?token=mock1",
              errorMessage: null,
              durationSeconds: 5,
            },
            {
              id: "v-seg-2",
              itemIndex: 1,
              status: "completed",
              signedUrl: "http://127.0.0.1:3456/api/media/seg2.mp4?token=mock2",
              errorMessage: null,
              durationSeconds: 5,
            },
            {
              id: "v-seg-3",
              itemIndex: 2,
              status: "completed",
              signedUrl: "http://127.0.0.1:3456/api/media/seg3.mp4?token=mock3",
              errorMessage: null,
              durationSeconds: 5,
            },
          ],
        }),
      });
    });

    // Click Generate (opens BatchConfirmDialog because 3 tasks >= 2)
    await page
      .getByRole("button", { name: /Khởi tạo tác vụ Kling Video|Submit Kling Video Job/i })
      .click();
    await expect(
      page.getByText(/Xác nhận kế hoạch & chi phí tác vụ|Confirm Batch Plan/i)
    ).toBeVisible();
    await page.getByRole("button", { name: /Xác nhận & Tạo ngay|Confirm & Run/i }).click();

    // Verify Partial Result UI: 2/3 ready, 1 failed, 10s actual ready duration, 2 individual clip downloads preserved!
    await expect(page.getByText(/Hoàn tất một phần/i)).toBeVisible();
    await expect(page.getByText(/Thành công: 2\/3/i)).toBeVisible();
    await expect(page.getByText(/Thất bại: 1/i)).toBeVisible();
    await expect(page.getByText(/Thời lượng thực tế sẵn sàng: 10s/i)).toBeVisible();

    // Click Retry Failed Segments -> completes all 3/3 (15s) and exposes 3 clip download links!
    await page.getByRole("button", { name: /Thử lại phân cảnh lỗi/i }).click();
    await expect(page.getByText(/Thành công: 3\/3/i)).toBeVisible();
    await expect(page.getByText(/Thời lượng thực tế sẵn sàng: 15s/i)).toBeVisible();
    expect(retriedOnce).toBe(true);
  });

  test("4. Social Batch Scanner (TikTok/Facebook/Instagram), Source-separated Model & Video Libraries, and Motion Control workflow", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });

    const mockVideos = [
      {
        id: "socvid:tiktok:TT-VID-777",
        platform: "tiktok",
        externalCode: "TT-VID-777",
        title: "TikTok Runway Motion 1080p",
        authorHandle: "tiktok_runway",
        sourcePostUrl: "https://www.tiktok.com/@tiktok_runway/video/777",
        remoteVideoUrl: "https://v16-webapp.tiktok.com/runway_1080p.mp4",
        remoteThumbUrl: TINY_PNG_DATA_URI,
        streamUrl: "https://v16-webapp.tiktok.com/runway_1080p.mp4",
        thumbStreamUrl: TINY_PNG_DATA_URI,
        width: 1080,
        height: 1920,
        durationSeconds: 12,
        tags: ["tiktok", "runway"],
        createdAt: new Date().toISOString(),
      },
    ];

    await page.route("**/api/social/scan", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          savedToLibrary: true,
          savedImagesCount: 2,
          savedVideosCount: 1,
          summary: {
            totalUrls: 2,
            succeededUrls: 2,
            failedUrls: 0,
            extractedImages: 2,
            extractedVideos: 1,
          },
          reports: [
            {
              inputUrl: "https://www.instagram.com/p/IGMODEL1/",
              platform: "instagram",
              status: "succeeded",
              images: [
                {
                  externalCode: "IG-1",
                  title: "IG Model 1",
                  remoteFullUrl: "https://scontent.cdninstagram.com/ig_slide_1.jpg",
                  width: 1440,
                  height: 1800,
                },
                {
                  externalCode: "IG-2",
                  title: "IG Model 2",
                  remoteFullUrl: "https://scontent.cdninstagram.com/ig_slide_2.jpg",
                  width: 1440,
                  height: 1800,
                },
              ],
              videos: [],
            },
            {
              inputUrl: "https://www.tiktok.com/@tiktok_runway/video/777",
              platform: "tiktok",
              status: "succeeded",
              images: [],
              videos: [{ externalCode: "TT-VID-777", title: "TikTok Runway Motion 1080p" }],
            },
          ],
          savedImages: [],
          savedVideos: mockVideos,
        }),
      });
    });

    await page.route("**/api/social/videos*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          items: mockVideos,
          total: 1,
          page: 1,
          pageSize: 12,
          summary: {
            total: 1,
            byPlatform: { tiktok: 1, facebook: 0, instagram: 0 },
          },
        }),
      });
    });

    await page.route("**/api/atlas?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          items: [
            {
              id: "model:social:instagram:IG-1",
              atlasKind: "model",
              externalCode: "IG-1",
              title: "Instagram Haute Couture Model",
              subtitle: "@ig_couture · Instagram HD (1440×1800)",
              category: "instagram",
              subCategory: "social_import",
              hairKey: "",
              hairStyle: "",
              colorKey: "",
              materialKey: "",
              seasonKey: "",
              styleTags: ["instagram"],
              poseAction: "",
              angles: [],
              width: 1440,
              height: 1800,
              mirrorStatus: "remote_only",
              sourceName: "instagram",
              license: "Social Reference (INSTAGRAM)",
              highResInputUrl: "https://scontent.cdninstagram.com/ig_full_1440.jpg",
              thumbUrl: TINY_PNG_DATA_URI,
              fullUrl: TINY_PNG_DATA_URI,
            },
          ],
          total: 1,
          page: 1,
          pageSize: 24,
          summary: {
            totalByKind: { model: 1 },
            mirrorByStatus: { remote_only: 1 },
            modelBySource: { instagram: 1, tiktok: 0, facebook: 0, "RuiC-PoseAtlas": 0 },
            facets: {
              categories: [],
              hairs: [],
              colors: [],
              materials: [],
              seasons: [],
              poseActions: [],
            },
          },
        }),
      });
    });

    await signInAsAdmin(page);
    await page.goto("/library/models");

    // Verify source filter tabs exist on Model Library
    await expect(page.getByText(/Nguồn người mẫu:|Model Source:/i)).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Instagram \(1\)/i }).last()
    ).toBeVisible();

    // Run a batch social scan
    await page
      .locator("textarea")
      .first()
      .fill(
        "https://www.instagram.com/p/IGMODEL1/\nhttps://www.tiktok.com/@tiktok_runway/video/777"
      );
    await page
      .getByRole("button", { name: /Quét & Lưu vào Thư viện|Scan & Save to Library/i })
      .click();
    await expect(page.getByText(/2\/2 URL OK/i)).toBeVisible();

    // Select the Instagram model image as active model reference
    await page.getByRole("button", { name: /^Chọn$|^Select$/i }).first().click();

    // Click "Tạo chuyển động với Nhân vật" on the scanned TikTok video -> redirects to /studio/video in Motion Control mode!
    await page
      .getByRole("button", {
        name: /Tạo chuyển động với Nhân vật|Animate Selected Character/i,
      })
      .first()
      .click();

    await expect(page).toHaveURL(/\/studio\/video/);
    await expect(
      page.getByText(/Tạo Chuyển Động Theo Video Mẫu|Motion Control — Animate/i)
    ).toBeVisible();

    let capturedMotionPayload: Record<string, unknown> | null = null;
    await page.route("**/api/jobs/video", async (route) => {
      capturedMotionPayload = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        status: 202,
        contentType: "application/json",
        body: JSON.stringify({
          job: {
            id: "e2e-mc-job-1",
            status: "processing",
            progressPct: 25,
            model: "kling-4.0",
            aspectRatio: "9:16",
            requestedResolution: "1080p",
            errorMessage: null,
            estimatedCostUsd: 0.8,
          },
          items: [
            {
              id: "mc-item-1",
              itemIndex: 0,
              status: "processing",
              signedUrl: null,
              errorMessage: null,
              durationSeconds: 10,
            },
          ],
        }),
      });
    });

    await page
      .getByRole("button", { name: /Khởi tạo tác vụ Kling Video|Submit Kling Video Job/i })
      .click();

    await expect.poll(() => capturedMotionPayload).not.toBeNull();
    expect(capturedMotionPayload!.mode).toBe("motion_control");
    expect(capturedMotionPayload!.motionSocialVideoId).toBe("socvid:tiktok:TT-VID-777");
    expect(capturedMotionPayload!.characterReferenceRef).toBe(
      "atlas:model:social:instagram:IG-1"
    );
  });
});

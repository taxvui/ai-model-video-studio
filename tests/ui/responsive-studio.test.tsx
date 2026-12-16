// @vitest-environment jsdom
import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AspectRatioSelector } from "@/components/studio/AspectRatioSelector";
import { BatchConfirmDialog } from "@/components/studio/BatchConfirmDialog";
import { StoryreelPlayer } from "@/components/studio/StoryreelPlayer";

describe("Studio UI Components", () => {
  it("renders proportional aspect ratio cards and disables unsupported ratios", () => {
    const onChange = vi.fn();
    render(
      <AspectRatioSelector
        value="9:16"
        supported={["1:1", "9:16", "16:9"]}
        onChange={onChange}
        locale="vi"
      />
    );

    expect(screen.getByText(/9:16/)).toBeInTheDocument();
    expect(screen.getByText(/TikTok, Reels, Shorts/)).toBeInTheDocument();
    const button219 = screen.getByText(/21:9/).closest("button");
    expect(button219).toBeDisabled();
  });

  it("StoryreelPlayer sorts segments by itemIndex, displays partial result counts, disables full merge when incomplete, and keeps individual clip downloads", () => {
    render(
      <StoryreelPlayer
        locale="vi"
        downloadLabel="Tải xuống"
        items={[
          {
            id: "seg-2",
            itemIndex: 1,
            variationIndex: 0,
            status: "failed",
            signedUrl: null,
            errorMessage: "Kling timeout",
            durationSeconds: 5,
            label: "Act 2 (5s)",
          },
          {
            id: "seg-1",
            itemIndex: 0,
            variationIndex: 0,
            status: "completed",
            signedUrl: "https://example.com/seg1.mp4?token=1",
            errorMessage: null,
            durationSeconds: 5,
            label: "Act 1 (5s)",
          },
          {
            id: "seg-3",
            itemIndex: 2,
            variationIndex: 0,
            status: "completed",
            signedUrl: "https://example.com/seg3.mp4?token=3",
            errorMessage: null,
            durationSeconds: 5,
            label: "Act 3 (5s)",
          },
        ]}
      />
    );

    // Shows exact completed vs failed counts and actual 10s ready duration (not planned 15s!)
    expect(screen.getByText(/Thành công: 2\/3/)).toBeInTheDocument();
    expect(screen.getByText(/Thất bại: 1/)).toBeInTheDocument();
    expect(screen.getByText(/Thời lượng thực tế sẵn sàng: 10s/)).toBeInTheDocument();

    // Merge button is disabled because segment 2 failed
    const mergeBtn = screen
      .getByText(/Chờ đủ 3 phân cảnh|Trình duyệt không hỗ trợ ghép/i)
      .closest("button");
    expect(mergeBtn).toBeDisabled();

    // Individual completed clips remain downloadable
    const downloadLinks = screen.getAllByRole("link");
    expect(downloadLinks).toHaveLength(2);
  });

  it("BatchConfirmDialog displays honest unavailable pricing message for Kling Effects when estimatedCostUsd is null", () => {
    render(
      <BatchConfirmDialog
        open={true}
        locale="vi"
        taskLabel="Kling Video Effects · 1×60s"
        count={12}
        estimatedCostUsd={null}
        breakdown={{
          model: "Kling Effects (1 mẫu)",
          resolution: "Template Native",
          durationSeconds: 60,
          subtasks: 12,
          variations: 1,
        }}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />
    );

    expect(
      screen.getByText(/Chưa có dữ liệu giá chính xác/i)
    ).toBeInTheDocument();
  });
});

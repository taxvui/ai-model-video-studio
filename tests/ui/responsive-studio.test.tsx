// @vitest-environment jsdom
import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AspectRatioSelector } from "@/components/studio/AspectRatioSelector";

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
});

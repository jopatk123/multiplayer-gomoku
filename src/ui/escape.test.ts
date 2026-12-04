import { describe, expect, it } from "vitest";
import { escapeHtml } from "./escape.ts";

describe("HTML 转义", () => {
  it("转义标签与引号", () => {
    expect(escapeHtml(`<img src="x" onerror='y'>`)).toBe(
      "&lt;img src=&quot;x&quot; onerror=&#39;y&#39;&gt;",
    );
  });
});

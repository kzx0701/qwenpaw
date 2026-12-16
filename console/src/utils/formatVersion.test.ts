import { describe, expect, it } from "vitest";
import { formatDisplayVersion } from "./formatVersion";

describe("formatDisplayVersion", () => {
  it("formats 1000-based PEP 440 and SemVer post versions as two-digit dotted build numbers", () => {
    expect(formatDisplayVersion("2.3.0.post1001")).toBe("2.3.0.post1.01");
    expect(formatDisplayVersion("2.3.0.post1013")).toBe("2.3.0.post1.13");
    expect(formatDisplayVersion("2.3.0+post.1014")).toBe("2.3.0.post1.14");
    expect(formatDisplayVersion("2.3.0.post2099")).toBe("2.3.0.post2.99");
    expect(formatDisplayVersion("v2.3.0+post.1005")).toBe("v2.3.0.post1.05");
  });

  it("keeps base dev/release versions and out-of-range numbers unchanged", () => {
    expect(formatDisplayVersion("")).toBe("");
    expect(formatDisplayVersion("2.3.0")).toBe("2.3.0");
    expect(formatDisplayVersion("2.3.0.post1")).toBe("2.3.0.post1");
    expect(formatDisplayVersion("2.3.0+post.7")).toBe("2.3.0+post.7");
    expect(formatDisplayVersion("2.2.0b3")).toBe("2.2.0b3");
  });
});

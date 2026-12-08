import { describe, expect, it } from "vitest";

import {
  creditMicros,
  creditProgress,
  formatCredits,
  isCreditBalance,
} from "./credits";

describe("enterprise Hub credit amounts", () => {
  it("keeps six decimal places exact", () => {
    expect(creditMicros("7.500001")).toBe(7_500_001n);
  });

  it("rejects malformed and incomplete balances", () => {
    expect(
      isCreditBalance({
        limit: "10",
        charged: "2.5",
        reserved: "0.25",
        remaining: "7.25",
        conservative: "0",
      }),
    ).toBe(true);
    expect(
      isCreditBalance({
        limit: "10",
        charged: "NaN",
        reserved: "0",
        remaining: "10",
        conservative: "0",
      }),
    ).toBe(false);
  });

  it("includes reservations in the occupied quota", () => {
    expect(
      creditProgress({
        limit: "10",
        charged: "2.5",
        reserved: "0.5",
        remaining: "7",
        conservative: "0",
      }),
    ).toBe(30);
  });

  it("renders tiny positive balances without rounding them to zero", () => {
    expect(formatCredits("0.000001", "zh-CN")).toBe("<0.01");
  });
});

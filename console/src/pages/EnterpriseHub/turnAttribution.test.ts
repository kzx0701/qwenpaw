import { afterEach, describe, expect, it } from "vitest";

import { applyChatPayloadTransforms } from "../Chat/chatPayload";
import {
  accountingFromResponse,
  attachEnterpriseSubmission,
  getLatestEnterpriseSubmission,
  setEnterpriseAttributionEnabled,
  sumCharged,
} from "./turnAttribution";

describe("authoritative turn accounting", () => {
  const accounting = {
    schema_version: 2,
    conversation_key: "c",
    turn_id: "t",
  };

  afterEach(() => {
    setEnterpriseAttributionEnabled(true);
  });

  it("reads persisted message metadata", () => {
    expect(
      accountingFromResponse({
        messages: [{ metadata: { qwenpaw_turn_usage: { usage: { accounting } } } }],
      }),
    ).toEqual(accounting);
  });

  it("does not use token counts as a credit amount", () => {
    expect(accountingFromResponse({ usage: { total_tokens: 100 } })).toBeNull();
  });

  it("adds exact amounts before display rounding", () => {
    expect(
      sumCharged([
        { credits: { charged: "0.000001" } },
        { credits: { charged: "1.000009" } },
      ]),
    ).toBe("1.000010");
  });

  it("rejects missing or invalid authoritative amounts", () => {
    expect(() => sumCharged([{ credits: { charged: "NaN" } }])).toThrow();
    expect(() => sumCharged([{}])).toThrow();
  });

  it("attaches and skips usage_submission_id based on attribution state", () => {
    setEnterpriseAttributionEnabled(true);
    const attached = attachEnterpriseSubmission(
      { session_id: "sess-1", request_context: { existing: true } },
      "agent-1",
    );
    const submissionId = (attached.request_context as Record<string, unknown>)
      .usage_submission_id as string;
    expect(submissionId).toMatch(/^[a-f0-9]{32}$/);
    expect(getLatestEnterpriseSubmission("agent-1", "sess-1")).toBe(submissionId);

    const viaPipeline = applyChatPayloadTransforms(
      { session_id: "sess-2" },
      "agent-1",
      undefined,
      [],
    );
    expect(
      (viaPipeline.request_context as Record<string, unknown>)
        .usage_submission_id,
    ).toMatch(/^[a-f0-9]{32}$/);

    setEnterpriseAttributionEnabled(false);
    const skipped = attachEnterpriseSubmission({ session_id: "sess-3" }, "agent-1");
    expect(skipped.request_context).toBeUndefined();
  });
});

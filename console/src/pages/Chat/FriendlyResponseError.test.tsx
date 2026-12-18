import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  classifyDisplayError,
  FriendlyResponseError,
} from "./FriendlyResponseError";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(() => {
  cleanup();
});

describe("classifyDisplayError", () => {
  it("prefers explicit backend kind and strips legacy dump tags", () => {
    const info = classifyDisplayError({
      code: "ModelTimeoutException",
      kind: "network_timeout",
      message: "LLM stream timed out after 120s [dump: /tmp/err.json]",
    });

    expect(info.kind).toBe("network_timeout");
    expect(info.cleanMessage).toBe("LLM stream timed out after 120s");
    expect(info.dumpPath).toBe("/tmp/err.json");
  });

  it.each([
    [{ code: "RateLimitError", message: "Error code: 429" }, "rate_limited"],
    [
      { code: "APIStatusError", message: "<html><title>413 Request Entity Too Large</title></html>" },
      "payload_too_large",
    ],
    [
      { code: "APIError", message: "maximum context length exceeded" },
      "context_overflow",
    ],
    [
      { code: "APIError", message: "DataInspectionFailed: content policy" },
      "content_safety",
    ],
    [
      { code: "APIError", message: "401 Unauthorized invalid_api_key" },
      "auth_error",
    ],
    [
      { code: "APIError", message: "503 Service Unavailable" },
      "service_busy",
    ],
    [
      { code: "TimeoutError", message: "Connection timed out" },
      "network_timeout",
    ],
  ] as const)("classifies %o as %s", (input, expected) => {
    expect(classifyDisplayError(input).kind).toBe(expected);
  });
});

describe("FriendlyResponseError", () => {
  it("hides raw English error details by default and reveals on toggle", () => {
    render(
      <FriendlyResponseError
        data={{
          code: "APIConnectionError",
          message: "RemoteProtocolError: peer closed connection without sending complete message body",
        }}
        hasPartialOutput
      />,
    );

    expect(
      screen.getByText("chat.friendlyError.network_timeout.summary"),
    ).toBeInTheDocument();

    // Raw English message stays tucked in secondary view by default.
    expect(screen.queryByText(/RemoteProtocolError/)).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "chat.friendlyError.showDetails" }),
    );
    expect(screen.getByText(/RemoteProtocolError/)).toBeInTheDocument();
  });
});

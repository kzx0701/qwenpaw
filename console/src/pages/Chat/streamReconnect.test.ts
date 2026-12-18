import { describe, expect, it, vi } from "vitest";
import {
  extractReconnectStatus,
  wrapAutoReconnectStream,
  type ReconnectStatus,
} from "./streamReconnect";

function makeSseResponse(
  chunks: Array<string | Error>,
): Response {
  const encoder = new TextEncoder();
  let idx = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (idx >= chunks.length) {
        controller.close();
        return;
      }
      const next = chunks[idx++];
      if (next instanceof Error) {
        controller.error(next);
        return;
      }
      controller.enqueue(encoder.encode(next));
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

async function readAllText(response: Response): Promise<string> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let out = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    out += decoder.decode(value, { stream: true });
  }
  return out + decoder.decode();
}

describe("streamReconnect", () => {
  it("reconnects on mid-stream transport failure and deduplicates replayed sequence numbers", async () => {
    const statuses: Array<ReconnectStatus | null> = [];
    const initial = makeSseResponse([
      'data: {"object":"message","sequence_number":1,"text":"hello"}\n\n',
      new TypeError("Failed to fetch"),
    ]);

    const openReconnect = vi.fn(async () =>
      makeSseResponse([
        'data: {"object":"message","sequence_number":1,"text":"hello"}\n\n',
        'data: {"type":"replay_end"}\n\n',
        'data: {"object":"message","sequence_number":2,"text":"world"}\n\n',
        'data: {"object":"response","sequence_number":3,"status":"completed"}\n\n',
      ]),
    );

    const wrapped = wrapAutoReconnectStream(initial, openReconnect, {
      maxRetries: 2,
      baseDelayMs: 100,
      onStatusChange: (s) => statuses.push(s),
    });

    const output = await readAllText(wrapped);
    expect(openReconnect).toHaveBeenCalledTimes(1);
    expect(output.match(/"text":"hello"/g)?.length).toBe(1);
    expect(output).toContain('"text":"world"');
    expect(output).toContain('"status":"completed"');
    expect(statuses[0]).toEqual({
      attempt: 1,
      maxAttempts: 2,
      phase: "reconnecting",
    });
    expect(statuses[statuses.length - 1]).toBeNull();
  });

  it("extracts backend reconnect status from heartbeat metadata", () => {
    expect(
      extractReconnectStatus({
        object: "message",
        type: "heartbeat",
        metadata: {
          qwenpaw_reconnect_status: {
            attempt: 1,
            max_attempts: 2,
            phase: "resuming",
          },
        },
      }),
    ).toEqual({ attempt: 1, maxAttempts: 2, phase: "resuming" });

    expect(extractReconnectStatus({ object: "message", type: "heartbeat" })).toBeNull();
  });
});

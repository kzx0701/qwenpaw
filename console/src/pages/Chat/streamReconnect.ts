export interface ReconnectStatus {
  attempt: number;
  maxAttempts: number;
  phase: "reconnecting" | "resuming";
}

export interface AutoReconnectOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  signal?: AbortSignal;
  onStatusChange?: (status: ReconnectStatus | null) => void;
}

const TERMINAL_RESPONSE_STATUSES = new Set([
  "completed",
  "failed",
  "cancelled",
  "canceled",
]);

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (error instanceof DOMException && error.name === "AbortError") {
    return true;
  }
  return (
    error instanceof Error &&
    (error.name === "AbortError" ||
      error.message.toLowerCase().includes("aborted"))
  );
}

function waitWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function parseSseDataEvent(rawEvent: string): Record<string, unknown> | null {
  const dataLines: string[] = [];
  for (const line of rawEvent.split(/\r?\n/)) {
    if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trimStart());
    }
  }
  if (!dataLines.length) return null;
  try {
    const parsed = JSON.parse(dataLines.join("\n"));
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function extractReconnectStatus(
  payload: Record<string, unknown>,
): ReconnectStatus | null {
  if (payload.type !== "heartbeat") return null;
  const meta = payload.metadata;
  if (!meta || typeof meta !== "object") return null;
  const status = (meta as Record<string, unknown>).qwenpaw_reconnect_status;
  if (!status || typeof status !== "object") return null;
  const rec = status as Record<string, unknown>;
  const attempt = Number(rec.attempt);
  const maxAttempts = Number(rec.max_attempts);
  if (!Number.isFinite(attempt) || !Number.isFinite(maxAttempts)) return null;
  const phase = rec.phase === "reconnecting" ? "reconnecting" : "resuming";
  return { attempt, maxAttempts, phase };
}

/**
 * Wrap an SSE fetch Response so that unexpected transport errors mid-stream
 * transparently reconnect via `openReconnectStream` with exponential back-off,
 * deduplicating replayed events by `sequence_number`.
 */
export function wrapAutoReconnectStream(
  response: Response,
  openReconnectStream: () => Promise<Response>,
  options: AutoReconnectOptions = {},
): Response {
  if (!response?.ok || !response.body) {
    return response;
  }

  const maxRetries = Math.max(0, options.maxRetries ?? 3);
  const baseDelayMs = Math.max(100, options.baseDelayMs ?? 1000);
  const { signal, onStatusChange } = options;

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let currentResponse: Response = response;
      let isReconnectedStream = false;
      let lastSeenSeq = -1;
      let seenTerminal = false;
      let retryCount = 0;

      const clearStatus = () => {
        try {
          onStatusChange?.(null);
        } catch {
          // Best-effort UI callback.
        }
      };

      const emitStatus = (status: ReconnectStatus) => {
        try {
          onStatusChange?.(status);
        } catch {
          // Best-effort UI callback.
        }
      };

      try {
        while (true) {
          const body = currentResponse.body;
          if (!body) {
            break;
          }
          const reader = body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";

          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) {
                buffer += decoder.decode();
                break;
              }
              if (retryCount > 0 && value && value.byteLength > 0) {
                retryCount = 0;
                clearStatus();
              }
              buffer += decoder.decode(value, { stream: true });

              let boundary = buffer.indexOf("\n\n");
              while (boundary !== -1) {
                const rawEvent = buffer.slice(0, boundary);
                buffer = buffer.slice(boundary + 2);
                boundary = buffer.indexOf("\n\n");

                const parsed = parseSseDataEvent(rawEvent);
                if (parsed) {
                  if (parsed.type === "replay_end") {
                    continue;
                  }
                  const seq =
                    typeof parsed.sequence_number === "number"
                      ? parsed.sequence_number
                      : null;
                  if (isReconnectedStream && seq !== null && seq <= lastSeenSeq) {
                    continue;
                  }
                  if (seq !== null && seq > lastSeenSeq) {
                    lastSeenSeq = seq;
                  }
                  if (
                    parsed.object === "response" &&
                    typeof parsed.status === "string" &&
                    TERMINAL_RESPONSE_STATUSES.has(parsed.status.toLowerCase())
                  ) {
                    seenTerminal = true;
                  }
                }

                controller.enqueue(encoder.encode(`${rawEvent}\n\n`));
              }
            }

            if (buffer.trim()) {
              controller.enqueue(encoder.encode(buffer));
            }
            break;
          } catch (readError) {
            try {
              await reader.cancel();
            } catch {
              // Ignore cancel errors on broken stream.
            }

            if (
              seenTerminal ||
              isAbortError(readError, signal) ||
              retryCount >= maxRetries
            ) {
              throw readError;
            }

            retryCount += 1;
            emitStatus({
              attempt: retryCount,
              maxAttempts: maxRetries,
              phase: "reconnecting",
            });

            const delay = baseDelayMs * 2 ** (retryCount - 1);
            await waitWithSignal(delay, signal);

            const nextResponse = await openReconnectStream();
            if (!nextResponse.ok) {
              throw new Error(
                `Reconnect failed with status ${nextResponse.status}`,
              );
            }
            currentResponse = nextResponse;
            isReconnectedStream = true;
          }
        }

        clearStatus();
        controller.close();
      } catch (fatalError) {
        clearStatus();
        controller.error(fatalError);
      }
    },
  });

  return new Response(stream, {
    status: response.status,
    statusText: response.statusText,
    headers: new Headers(response.headers),
  });
}

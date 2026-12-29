import type { IncomingMessage, ServerResponse } from "node:http";
import { GenerationError } from "../application/generation-error.js";
import type { GenerationEvent } from "../application/contracts.js";
import type { GenerationLimits } from "../application/validation.js";
import type {
  GenerationEngine,
  GenerationSession,
  TrustedGenerationContext,
} from "../application/generation-engine.js";

export interface StreamPersistenceHooks {
  observe(
    event: GenerationEvent,
    runtimeStatus: string,
  ): Promise<GenerationEvent>;
  close(runtimeStatus: string, failureCode?: string): Promise<void>;
}

const terminalEvents = new Set<GenerationEvent["type"]>([
  "run.completed",
  "run.cancelled",
  "run.failed",
]);

/** Not mounted in AppModule. A future authenticated controller supplies trusted context. */
export async function handleGenerationStream(
  engine: GenerationEngine,
  body: unknown,
  context: TrustedGenerationContext,
  request: IncomingMessage,
  response: ServerResponse,
  limits: GenerationLimits,
  requestId: string,
): Promise<void> {
  let session: GenerationSession;
  try {
    session = engine.begin(body, context);
  } catch (error: unknown) {
    const safe =
      error instanceof GenerationError
        ? error
        : new GenerationError("GENERATION_FAILED");
    response.writeHead(safe.status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    response.end(
      JSON.stringify({
        error: { code: safe.code, message: safe.message, requestId },
      }),
    );
    return;
  }

  await handlePreparedGenerationStream(
    session,
    request,
    response,
    limits,
    requestId,
  );
}

/** The persistence coordinator has committed acceptance before this function flushes headers. */
export async function handlePreparedGenerationStream(
  session: GenerationSession,
  request: IncomingMessage,
  response: ServerResponse,
  limits: GenerationLimits,
  requestId: string,
  hooks?: StreamPersistenceHooks,
  privateResponse = false,
  finishInvocation?: () => void | Promise<void>,
): Promise<void> {
  const finalize = async () => {
    try {
      await hooks?.close(session.status, session.terminalFailureCode);
    } catch {
      /* Recovery records a nonterminal durable run. */
    } finally {
      await finishInvocation?.();
    }
  };
  const onDisconnect = () => {
    if (!response.writableEnded) session.cancel("transport");
  };
  request.on("aborted", onDisconnect);
  response.on("close", onDisconnect);
  try {
    response.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": privateResponse
        ? "no-store, no-transform"
        : "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    response.flushHeaders();
    if (request.aborted || response.destroyed) session.cancel("transport");
  } catch {
    request.off("aborted", onDisconnect);
    response.off("close", onDisconnect);
    session.cancel("transport");
    if (finishInvocation) await finalize();
    response.destroy();
    return;
  }
  let terminalSent = false;
  let lastSequence = 0;
  try {
    for await (const item of session.events()) {
      if (response.destroyed) break;
      const event = hooks ? await hooks.observe(item, session.status) : item;
      await writeFrame(response, event, limits);
      lastSequence = event.sequence;
      if (terminalEvents.has(event.type)) {
        terminalSent = true;
        break;
      }
    }
    if (!terminalSent && !response.destroyed) {
      const fallback: GenerationEvent = {
        type: "run.failed",
        runId: session.runId,
        sequence: ++lastSequence,
        code: "GENERATION_FAILED",
      };
      await writeFrame(response, fallback, limits);
    }
  } catch (error: unknown) {
    session.cancel(response.destroyed ? "transport" : "stream_cleanup");
    if (!response.destroyed && !terminalSent) {
      try {
        const fallback: GenerationEvent = {
          type: "run.failed",
          runId: session.runId,
          sequence: ++lastSequence,
          code:
            error instanceof GenerationError &&
            error.code === "STORAGE_UNAVAILABLE"
              ? "STORAGE_UNAVAILABLE"
              : "GENERATION_FAILED",
        };
        await writeFrame(response, fallback, limits);
      } catch {
        // A broken transport cannot deliver an error event; close it below.
      }
    }
  } finally {
    request.off("aborted", onDisconnect);
    response.off("close", onDisconnect);
    session.cancel("stream_cleanup");
    try {
      await finalize();
    } finally {
      if (!response.destroyed) response.end();
    }
  }
}

export function serializeSseEvent(event: GenerationEvent): string {
  return `id: ${event.sequence}\nevent: ${event.type}\ndata: ${JSON.stringify({ version: 1, ...event })}\n\n`;
}

async function writeFrame(
  response: ServerResponse,
  event: GenerationEvent,
  limits: GenerationLimits,
): Promise<void> {
  const frame = serializeSseEvent(event);
  const bytes = Buffer.byteLength(frame, "utf8");
  if (
    bytes > limits.maxSseBufferBytes ||
    response.writableLength + bytes > limits.maxSseBufferBytes
  ) {
    throw new GenerationError("CAPACITY_EXCEEDED");
  }
  if (response.write(frame, "utf8")) return;
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      response.off("drain", drained);
      response.off("close", closed);
      response.off("error", closed);
    };
    const drained = () => {
      cleanup();
      resolve();
    };
    const closed = () => {
      cleanup();
      reject(new Error("SSE transport closed"));
    };
    const timer = setTimeout(closed, limits.backpressureTimeoutMs);
    response.once("drain", drained);
    response.once("close", closed);
    response.once("error", closed);
  });
}

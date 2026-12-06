import { errorJson } from "@/lib/server/api";
import { getRun, getRunEvents } from "@/lib/server/db";

type Context = { params: Promise<{ id: string }> };

const TERMINAL = new Set([
  "completed",
  "completed_with_errors",
  "failed",
  "cancelled",
  "awaiting_approval",
]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function GET(request: Request, context: Context) {
  const { id } = await context.params;
  if (!getRun(id)) return errorJson("Run not found", 404);
  const url = new URL(request.url);
  let last = Number(url.searchParams.get("after") ?? 0);
  const encoder = new TextEncoder();
  let closed = false;

  const stream = new ReadableStream({
    start(controller) {
      const send = (data: unknown) => {
        if (closed) return;
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(data)}\n\n`),
        );
      };
      void (async () => {
        try {
          while (!closed) {
            const events = getRunEvents(id, last, 300);
            for (const event of events) {
              send({ kind: "event", ...event });
              last = event.seq;
            }
            const run = getRun(id);
            if (!run) break;
            if (events.length === 0) {
              send({ kind: "heartbeat", status: run.status, ts: Date.now() });
              if (TERMINAL.has(run.status)) {
                send({ kind: "end", status: run.status });
                break;
              }
            }
            await sleep(events.length > 0 ? 60 : 600);
          }
        } catch {
          /* client disconnected */
        } finally {
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        }
      })();
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}

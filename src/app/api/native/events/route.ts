import { connection } from "next/server";
import { devOnly, subscribe } from "@/lib/native/server";

/** GET ?session= → server-sent events: one firmware protocol message per `data:` line */
export async function GET(req: Request) {
  const denied = devOnly();
  if (denied) return denied;
  await connection();
  const session = new URL(req.url).searchParams.get("session") ?? "";
  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let open = true;
      const write = (text: string) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          open = false;
        }
      };
      write(": connected\n\n");
      const unsubscribe = subscribe(session, (line) => write(`data: ${line}\n\n`));
      const keepAlive = setInterval(() => write(": ping\n\n"), 15000);
      cleanup = () => {
        if (!open) return;
        open = false;
        clearInterval(keepAlive);
        unsubscribe();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
      req.signal.addEventListener("abort", () => cleanup());
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

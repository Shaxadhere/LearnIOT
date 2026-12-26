import { buildProject, devOnly } from "@/lib/native/server";

/** POST { dir, env? } → streamed PlatformIO-style build log, ending with `@@RESULT {...}` */
export async function POST(req: Request) {
  const denied = devOnly();
  if (denied) return denied;
  const body = (await req.json().catch(() => ({}))) as { dir?: string; env?: string };
  const encoder = new TextEncoder();
  const gen = buildProject(String(body.dir ?? ""), body.env);
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await gen.next();
        if (done) controller.close();
        else controller.enqueue(encoder.encode(value));
      } catch (e) {
        controller.enqueue(encoder.encode(`\nBuild crashed: ${String(e)}\n@@RESULT ${JSON.stringify({ ok: false, error: String(e) })}\n`));
        controller.close();
      }
    },
    async cancel() {
      await gen.return(undefined);
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}

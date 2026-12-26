import { devOnly, startSession, type StartOptions } from "@/lib/native/server";

/** POST { session, binary, stateDir?, wake?, ext1Status? } → spawns the firmware process */
export async function POST(req: Request) {
  const denied = devOnly();
  if (denied) return denied;
  const body = (await req.json().catch(() => ({}))) as Partial<StartOptions>;
  const r = startSession({ session: String(body.session ?? ""), binary: String(body.binary ?? ""), stateDir: body.stateDir, wake: body.wake, ext1Status: body.ext1Status });
  return Response.json(r, { status: r.ok ? 200 : 400 });
}

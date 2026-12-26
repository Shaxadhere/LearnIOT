import { devOnly, sendToSession } from "@/lib/native/server";

/** POST { session, msgs: [...] } → writes protocol messages to the firmware's stdin */
export async function POST(req: Request) {
  const denied = devOnly();
  if (denied) return denied;
  const body = (await req.json().catch(() => ({}))) as { session?: string; msgs?: unknown[] };
  const r = sendToSession(String(body.session ?? ""), Array.isArray(body.msgs) ? body.msgs : []);
  return Response.json(r, { status: r.ok ? 200 : 409 });
}

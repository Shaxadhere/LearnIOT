import { devOnly, stopSession } from "@/lib/native/server";

/** POST { session } → kills the firmware process (power off) */
export async function POST(req: Request) {
  const denied = devOnly();
  if (denied) return denied;
  const body = (await req.json().catch(() => ({}))) as { session?: string };
  return Response.json(stopSession(String(body.session ?? "")));
}

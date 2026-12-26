import { devOnly, eraseSession } from "@/lib/native/server";

/** POST { session } → deletes the board's flash (NVS, LittleFS, RTC memory), like `pio run -t erase` */
export async function POST(req: Request) {
  const denied = devOnly();
  if (denied) return denied;
  const body = (await req.json().catch(() => ({}))) as { session?: string };
  return Response.json(eraseSession(String(body.session ?? "")));
}

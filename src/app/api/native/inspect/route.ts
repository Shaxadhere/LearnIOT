import { devOnly, inspectProject } from "@/lib/native/server";

/** POST { dir, env? } → PlatformIO project summary */
export async function POST(req: Request) {
  const denied = devOnly();
  if (denied) return denied;
  const body = (await req.json().catch(() => ({}))) as { dir?: string; env?: string };
  const info = inspectProject(String(body.dir ?? ""), body.env);
  const { _libs, _flags, _srcFiles, ...pub } = info;
  void _libs;
  void _flags;
  void _srcFiles;
  return Response.json(pub, { status: info.ok ? 200 : 400 });
}

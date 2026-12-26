import { promises as fs } from "node:fs";
import path from "node:path";

/** Read one source file of a PlatformIO project (read-only viewer in the Code tab). Development only. */
export async function POST(req: Request) {
  if (process.env.NODE_ENV === "production") return Response.json({ ok: false, error: "disabled in production" }, { status: 403 });
  try {
    const { dir, file } = (await req.json()) as { dir: string; file: string };
    const root = path.resolve(dir);
    const full = path.resolve(root, file);
    if (!full.startsWith(root + path.sep)) return Response.json({ ok: false, error: "outside project" }, { status: 400 });
    if (!/\.(c|cc|cpp|h|hpp|ino|ini|md|txt|json|csv)$/i.test(full)) return Response.json({ ok: false, error: "not a source file" }, { status: 400 });
    const stat = await fs.stat(full);
    if (stat.size > 512 * 1024) return Response.json({ ok: false, error: "file too large" }, { status: 400 });
    return Response.json({ ok: true, text: await fs.readFile(full, "utf8") });
  } catch (e) {
    return Response.json({ ok: false, error: String((e as Error).message ?? e) }, { status: 400 });
  }
}

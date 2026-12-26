import { devOnly } from "@/lib/native/server";

/**
 * POST { url, method, headers, body } → makes that HTTP request from the dev server and returns
 * { ok: true, status, contentType, body } or { ok: false, error: "refused" | "dns" | "timeout" | "tls" | "network" }.
 *
 * This is the simulated 4G modem's way onto the real internet: with the board's telemetry server set
 * to "your server", HTTPACTION requests are delivered to a real backend (e.g. next-server on
 * localhost:4000), as a public tunnel would. The browser can't do it itself (cross-origin).
 *
 * Development only. Same-origin JSON only: a page on another site can't use this to make your dev
 * server send requests (a cross-site JSON POST needs a CORS preflight, which this route never grants).
 */
const METHODS = new Set(["GET", "POST", "HEAD", "DELETE", "PUT"]);
const HOP_BY_HOP = new Set(["host", "connection", "content-length", "transfer-encoding", "keep-alive", "upgrade", "te", "trailer", "proxy-connection"]);
const MAX_BODY = 1_000_000; // well above the A7670E's HTTPDATA limit
const MAX_RESPONSE = 256 * 1024;
const TIMEOUT_MS = 30_000;

const fail = (status: number, error: string) => Response.json({ ok: false, error }, { status });

export async function POST(req: Request) {
  const denied = devOnly();
  if (denied) return denied;
  const site = req.headers.get("sec-fetch-site");
  if (!(req.headers.get("content-type") ?? "").includes("application/json") || (site && site !== "same-origin")) {
    return fail(403, "same-origin JSON requests only");
  }
  const b = (await req.json().catch(() => null)) as { url?: unknown; method?: unknown; headers?: unknown; body?: unknown } | null;
  let target: URL;
  try {
    target = new URL(String(b?.url ?? ""));
  } catch {
    return fail(400, "invalid URL");
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") return fail(400, "only http:// and https:// URLs");
  const method = String(b?.method ?? "GET").toUpperCase();
  if (!METHODS.has(method)) return fail(400, `unsupported method ${method}`);
  const body = typeof b?.body === "string" ? b.body : "";
  if (body.length > MAX_BODY) return fail(413, "request body too large");
  const headers = new Headers();
  if (b?.headers && typeof b.headers === "object") {
    for (const [k, v] of Object.entries(b.headers as Record<string, unknown>)) {
      if (typeof v === "string" && /^[A-Za-z0-9-]+$/.test(k) && !HOP_BY_HOP.has(k.toLowerCase())) headers.set(k, v);
    }
  }

  const started = Date.now();
  try {
    const r = await fetch(target, {
      method,
      headers,
      body: method === "GET" || method === "HEAD" ? undefined : body,
      redirect: "manual", // the A76XX HTTP client reports 3xx, it doesn't follow them
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = method === "HEAD" ? "" : await r.text();
    return Response.json({
      ok: true,
      status: r.status,
      contentType: r.headers.get("content-type") ?? "",
      body: text.slice(0, MAX_RESPONSE),
      truncated: text.length > MAX_RESPONSE,
      ms: Date.now() - started,
    });
  } catch (e) {
    const err = e as { name?: string; message?: string; cause?: { code?: string } };
    const code = err.cause?.code ?? "";
    const error =
      err.name === "TimeoutError"
        ? "timeout"
        : code === "ENOTFOUND" || code === "EAI_AGAIN"
          ? "dns"
          : code === "ECONNREFUSED"
            ? "refused"
            : /CERT|SSL|TLS/.test(code)
              ? "tls"
              : "network";
    return Response.json({ ok: false, error, detail: code || err.message || String(e), ms: Date.now() - started });
  }
}

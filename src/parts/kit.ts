import type { ModelCtx } from "@/lib/types";

/** Shared helpers for device models */

export interface PowerInfo {
  ok: boolean;
  v: number;
  low: boolean;
}

/**
 * Checks the supply across vcc/gnd pins and raises a helpful problem if the module
 * is unpowered, under- or over-volted.
 */
export function power(ctx: ModelCtx, range: [number, number], vcc = "VCC", gnd = "GND"): PowerInfo {
  const sv = ctx.sig(vcc);
  const sg = ctx.sig(gnd);
  const name = ctx.def.name;
  const v = ctx.supply(vcc, gnd);
  if (v < 0.5) {
    const missing: string[] = [];
    if (sv.strength < 2 || !(sv.v > 0.5)) missing.push(`${vcc} → a ${range[0] >= 4.5 ? "5V" : range[1] < 4 ? "3.3V" : "3.3V or 5V"} pin`);
    if (sg.strength < 2 || Math.abs(sg.v) > 0.3) missing.push(`${gnd} → GND`);
    const none = sv.strength === 0 && sg.strength === 0;
    ctx.problem("power", `${name} is not powered${missing.length ? `: connect ${missing.join(" and ")}` : ""}.`, none ? "info" : "warn");
    return { ok: false, v: 0, low: false };
  }
  if (v > range[1] + 0.35) {
    ctx.problem("power", `${name}: ${v.toFixed(1)} V on ${vcc} exceeds its ${range[1]} V maximum — a real module would be damaged.`, "error");
    return { ok: true, v, low: false };
  }
  if (v < range[0] - 0.15) {
    ctx.problem("power", `${name}: only ${v.toFixed(1)} V on ${vcc} (needs ${range[0]}–${range[1]} V). It may behave erratically.`, "warn");
    return { ok: true, v, low: true };
  }
  ctx.problem("power", null);
  return { ok: true, v, low: false };
}

/** Rate-limited logger: at most one message per key every `ms` */
export function throttle(ctx: ModelCtx, ms: number) {
  const last = new Map<string, number>();
  return (key: string, msg: string, dir: Parameters<ModelCtx["log"]>[1] = "tx", force = false) => {
    const t = ctx.now();
    if (!force && t - (last.get(key) ?? -1e9) < ms) return;
    last.set(key, t);
    ctx.log(msg, dir);
  };
}

export const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;

export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);

/** smooth noise source so sensor values drift realistically instead of jumping */
export function drift(amp: number, speed = 0.002) {
  let v = 0;
  let target = 0;
  return () => {
    if (Math.random() < speed * 10) target = gauss() * amp;
    v += (target - v) * 0.05;
    return v;
  };
}

/** digital level as seen by a module input (TTL-ish threshold relative to its supply) */
export function high(ctx: ModelCtx, pin: string, vcc: number, frac = 0.5) {
  const s = ctx.sig(pin);
  if (!Number.isFinite(s.v) || s.strength === 0) return false;
  return s.v > Math.max(1.6, vcc * frac);
}

export const fmtV = (v: number) => `${v.toFixed(2)} V`;

import type { PartDef, PartInstance, Pt, Rot } from "./types";

export const GRID = 10;

export const snap = (v: number, g = GRID) => Math.round(v / g) * g;

/** Rotate a point local to a part (0..w, 0..h) into the part's rotated frame (still top-left anchored). */
export function rotLocal(p: Pt, w: number, h: number, rot: Rot): Pt {
  switch (rot) {
    case 90:
      return { x: h - p.y, y: p.x };
    case 180:
      return { x: w - p.x, y: h - p.y };
    case 270:
      return { x: p.y, y: w - p.x };
    default:
      return { x: p.x, y: p.y };
  }
}

export function partSize(def: PartDef, rot: Rot) {
  return rot === 90 || rot === 270 ? { w: def.h, h: def.w } : { w: def.w, h: def.h };
}

export function pinPos(part: PartInstance, def: PartDef, pinId: string): Pt | null {
  const pin = def.pins.find((p) => p.id === pinId);
  if (!pin) return null;
  const r = rotLocal(pin, def.w, def.h, part.rot);
  return { x: part.x + r.x, y: part.y + r.y };
}

export function partTransform(part: PartInstance, def: PartDef) {
  const { x, y, rot } = part;
  switch (rot) {
    case 90:
      return `translate(${x + def.h} ${y}) rotate(90)`;
    case 180:
      return `translate(${x + def.w} ${y + def.h}) rotate(180)`;
    case 270:
      return `translate(${x} ${y + def.w}) rotate(270)`;
    default:
      return `translate(${x} ${y})`;
  }
}

/** Exit direction of a pin (unit vector, in world space) – used to make wires leave pins nicely */
export function pinDir(part: PartInstance, def: PartDef, pinId: string): Pt {
  const pin = def.pins.find((p) => p.id === pinId);
  if (!pin) return { x: 0, y: 1 };
  const dl = pin.x;
  const dr = def.w - pin.x;
  const dt = pin.y;
  const db = def.h - pin.y;
  const m = Math.min(dl, dr, dt, db);
  let d: Pt = m === db ? { x: 0, y: 1 } : m === dt ? { x: 0, y: -1 } : m === dl ? { x: -1, y: 0 } : { x: 1, y: 0 };
  for (let r = 0; r < part.rot; r += 90) d = { x: -d.y, y: d.x };
  return d;
}

export function uid(prefix = "") {
  return prefix + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);
}

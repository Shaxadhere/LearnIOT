"use client";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useEditor } from "@/lib/store";
import { useSim } from "@/lib/simStore";
import { getDef } from "@/parts";
import { partSize, partTransform, pinDir, pinPos, snap } from "@/lib/geometry";
import type { PartInstance, Pt, WireInst } from "@/lib/types";
import { GlobalDefs } from "@/parts/svg";
import { IconButton } from "./ui";
import { getSim } from "@/lib/controller";

const EMPTY = Object.freeze({}) as Record<string, unknown>;

const PartView = memo(function PartView({ part, selected }: { part: PartInstance; selected: boolean }) {
  const def = getDef(part.type);
  const vis = useSim((s) => s.visual[part.id]) ?? EMPTY;
  const running = useSim((s) => s.running);
  const status = useSim((s) => s.boardStatus[part.id]);
  const up = useSim((s) => (s.upload?.board === part.id ? s.upload : null));
  const setProp = useCallback((k: string, v: string | number | boolean) => useEditor.getState().setProp(part.id, k, v, false), [part.id]);
  if (!def) return null;
  const pad = def.pad ?? {};
  const l = (pad.l ?? 0) + 4;
  const t = (pad.t ?? 0) + 4;
  return (
    <g transform={partTransform(part, def)} data-part={part.id} style={{ cursor: "move" }}>
      {def.render({ part, vis: vis as Record<string, never>, running, setProp })}
      {selected && (
        <rect
          x={-l}
          y={-t}
          width={def.w + l + (pad.r ?? 0) + 4}
          height={def.h + t + (pad.b ?? 0) + 4}
          fill="none"
          stroke="#3b82f6"
          strokeWidth={1.2}
          strokeDasharray="5 3"
          rx={4}
          style={{ pointerEvents: "none" }}
        />
      )}
      {def.board && up && (up.phase === "compiling" || up.phase === "uploading") ? (
        <g style={{ pointerEvents: "none" }}>
          <rect x={def.w / 2 - 70} y={-28} width={140} height={18} rx={9} fill="#0f766e" />
          <rect x={def.w / 2 - 66} y={-14} width={132 * (up.progress / 100)} height={2} rx={1} fill="#5eead4" />
          <text x={def.w / 2} y={-20} textAnchor="middle" dominantBaseline="central" fontSize={7} fill="#fff" fontFamily="ui-sans-serif, system-ui">
            {up.phase === "compiling" ? "⚙ compiling firmware…" : `⬆ flashing firmware ${Math.round(up.progress)}%`}
          </text>
        </g>
      ) : (
        def.board &&
        running &&
        status &&
        status.state !== "running" &&
        status.state !== "stopped" && (
          <g style={{ pointerEvents: "none" }}>
            <rect x={def.w / 2 - 60} y={-26} width={120} height={16} rx={8} fill={status.state === "booting" ? "#2563eb" : status.message === "deep sleep" ? "#4338ca" : "#dc2626"} />
            <text x={def.w / 2} y={-18} textAnchor="middle" dominantBaseline="central" fontSize={7} fill="#fff" fontFamily="ui-sans-serif, system-ui">
              {status.state === "error"
                ? `✖ ${status.message === "no firmware" ? "no firmware — press Upload" : status.message === "native runner unavailable" ? "native runner unavailable" : "compile error — see Problems"}`
                : status.message === "deep sleep"
                  ? "zZ deep sleep — waits for a wake-up"
                  : status.state === "halted"
                    ? "⚠ crashed — see Serial"
                    : status.state === "uploading"
                      ? "in bootloader…"
                      : "booting…"}
            </text>
          </g>
        )
      )}
    </g>
  );
});

export type WireShape = "curve" | "straight";
export const shapeOf = (w: WireInst): WireShape => w.shape ?? (w.pts.length ? "straight" : "curve");

interface Seg {
  p0: Pt;
  c1: Pt;
  c2: Pt;
  p1: Pt;
}

/** Smooth wire: a Catmull-Rom spline through every bend point, leaving/entering pins along their direction. */
function curveSegments(a: Pt, b: Pt, pts: Pt[], da: Pt, db: Pt): Seg[] {
  const all = [a, ...pts, b];
  const n = all.length;
  const dist = (p: Pt, q: Pt) => Math.hypot(q.x - p.x, q.y - p.y);
  const tan = (i: number): Pt => {
    if (i === 0) {
      const k = 3 * Math.min(70, Math.max(14, dist(all[0], all[1]) * 0.45));
      return { x: da.x * k, y: da.y * k };
    }
    if (i === n - 1) {
      const k = 3 * Math.min(70, Math.max(14, dist(all[n - 2], all[n - 1]) * 0.45));
      return { x: -db.x * k, y: -db.y * k };
    }
    return { x: (all[i + 1].x - all[i - 1].x) / 2, y: (all[i + 1].y - all[i - 1].y) / 2 };
  };
  const segs: Seg[] = [];
  for (let i = 0; i < n - 1; i++) {
    const t0 = tan(i);
    const t1 = tan(i + 1);
    segs.push({
      p0: all[i],
      c1: { x: all[i].x + t0.x / 3, y: all[i].y + t0.y / 3 },
      c2: { x: all[i + 1].x - t1.x / 3, y: all[i + 1].y - t1.y / 3 },
      p1: all[i + 1],
    });
  }
  return segs;
}

const bez = (s: Seg, t: number): Pt => {
  const u = 1 - t;
  return {
    x: u * u * u * s.p0.x + 3 * u * u * t * s.c1.x + 3 * u * t * t * s.c2.x + t * t * t * s.p1.x,
    y: u * u * u * s.p0.y + 3 * u * u * t * s.c1.y + 3 * u * t * t * s.c2.y + t * t * t * s.p1.y,
  };
};

function distToSegment(p: Pt, a: Pt, b: Pt) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Index at which a new bend point clicked at `p` belongs (the segment it was clicked on). */
function insertIndex(a: Pt, b: Pt, pts: Pt[], da: Pt, db: Pt, shape: WireShape, p: Pt) {
  const all = [a, ...pts, b];
  let best = 0;
  let bd = Infinity;
  if (shape === "curve") {
    curveSegments(a, b, pts, da, db).forEach((s, i) => {
      let prev = s.p0;
      for (let k = 1; k <= 20; k++) {
        const q = bez(s, k / 20);
        const d = distToSegment(p, prev, q);
        if (d < bd) {
          bd = d;
          best = i;
        }
        prev = q;
      }
    });
  } else {
    for (let i = 0; i < all.length - 1; i++) {
      const d = distToSegment(p, all[i], all[i + 1]);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
  }
  return best;
}

function wirePath(a: Pt, b: Pt, pts: Pt[], da: Pt, db: Pt, shape: WireShape = "straight") {
  if (pts.length && shape === "curve") {
    const segs = curveSegments(a, b, pts, da, db);
    return `M${a.x} ${a.y}` + segs.map((s) => ` C${s.c1.x} ${s.c1.y} ${s.c2.x} ${s.c2.y} ${s.p1.x} ${s.p1.y}`).join("");
  }
  if (!pts.length) {
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    const k = Math.min(70, Math.max(14, d * 0.45));
    return `M${a.x} ${a.y} C${a.x + da.x * k} ${a.y + da.y * k} ${b.x + db.x * k} ${b.y + db.y * k} ${b.x} ${b.y}`;
  }
  const all = [a, ...pts, b];
  let d = `M${a.x} ${a.y}`;
  for (let i = 1; i < all.length - 1; i++) {
    const p = all[i];
    const prev = all[i - 1];
    const next = all[i + 1];
    const r = Math.min(8, Math.hypot(p.x - prev.x, p.y - prev.y) / 2, Math.hypot(next.x - p.x, next.y - p.y) / 2);
    const v1 = { x: p.x - prev.x, y: p.y - prev.y };
    const v2 = { x: next.x - p.x, y: next.y - p.y };
    const l1 = Math.hypot(v1.x, v1.y) || 1;
    const l2 = Math.hypot(v2.x, v2.y) || 1;
    d += ` L${p.x - (v1.x / l1) * r} ${p.y - (v1.y / l1) * r} Q${p.x} ${p.y} ${p.x + (v2.x / l2) * r} ${p.y + (v2.y / l2) * r}`;
  }
  d += ` L${b.x} ${b.y}`;
  return d;
}

function shade(hex: string, f: number) {
  const n = parseInt(hex.slice(1), 16);
  const c = (s: number) => Math.max(0, Math.min(255, Math.round(((n >> s) & 255) * f)));
  return `rgb(${c(16)},${c(8)},${c(0)})`;
}

const WireView = memo(function WireView({ w, a, b, da, db, selected, current }: { w: WireInst; a: Pt; b: Pt; da: Pt; db: Pt; selected: boolean; current: number }) {
  const d = wirePath(a, b, w.pts, da, db, shapeOf(w));
  const light = w.color.toLowerCase() === "#ffffff";
  return (
    <g data-wire={w.id} style={{ cursor: "pointer" }}>
      <path d={d} stroke="transparent" strokeWidth={10} fill="none" />
      <path d={d} stroke="rgba(0,0,0,0.25)" strokeWidth={4.6} fill="none" transform="translate(0.8 1.6)" strokeLinecap="round" strokeLinejoin="round" style={{ pointerEvents: "none" }} />
      <path d={d} stroke={selected ? "#3b82f6" : shade(w.color, light ? 0.7 : 0.55)} strokeWidth={selected ? 5.6 : 4.4} fill="none" strokeLinecap="round" strokeLinejoin="round" style={{ pointerEvents: "none" }} />
      <path d={d} stroke={w.color} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" style={{ pointerEvents: "none" }} />
      <path d={d} stroke="#fff" strokeOpacity={0.35} strokeWidth={0.9} fill="none" transform="translate(-0.5 -0.6)" strokeLinecap="round" style={{ pointerEvents: "none" }} />
      {current > 0 && <path d={d} stroke="#fff" strokeOpacity={0.55} strokeWidth={1.2} fill="none" strokeDasharray="2 10" className="wire-flow" style={{ pointerEvents: "none" }} />}
      {[a, b].map((p, i) => (
        <rect key={i} x={p.x - 2.6} y={p.y - 2.6} width={5.2} height={5.2} rx={1} fill="#222" style={{ pointerEvents: "none" }} />
      ))}
      {w.pts.map((p, i) =>
        selected ? (
          <g key={i}>
            <circle cx={p.x} cy={p.y} r={7} fill="#3b82f6" opacity={0.18} style={{ pointerEvents: "none" }} />
            <circle data-wpt={`${w.id}|${i}`} cx={p.x} cy={p.y} r={4.2} fill="#fff" stroke="#3b82f6" strokeWidth={1.6} style={{ cursor: "grab" }} />
          </g>
        ) : (
          <circle key={i} cx={p.x} cy={p.y} r={1.6} fill="#fff" opacity={0.55} style={{ pointerEvents: "none" }} className="wire-bend-dot" />
        ),
      )}
    </g>
  );
});

interface Hover {
  part: string;
  pin: string;
  x: number;
  y: number;
  sx: number;
  sy: number;
}

export default function Canvas() {
  const project = useEditor((s) => s.project);
  const view = useEditor((s) => s.view);
  const selection = useEditor((s) => s.selection);
  const wiring = useEditor((s) => s.wiring);
  const running = useSim((s) => s.running);
  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const [mouse, setMouse] = useState<Pt>({ x: 0, y: 0 });
  const [, force] = useState(0);
  const drag = useRef<
    | { kind: "part"; id: string; dx: number; dy: number; moved: boolean; sx: number; sy: number }
    | { kind: "pan"; sx: number; sy: number; vx: number; vy: number; moved: boolean }
    | { kind: "wpt"; id: string; idx: number }
    | null
  >(null);

  const toWorld = useCallback(
    (cx: number, cy: number): Pt => {
      const r = svgRef.current!.getBoundingClientRect();
      const v = useEditor.getState().view;
      return { x: (cx - r.left - v.x) / v.zoom, y: (cy - r.top - v.y) / v.zoom };
    },
    [],
  );

  // wheel zoom around cursor
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = useEditor.getState().view;
      const r = el.getBoundingClientRect();
      if (!e.ctrlKey && !e.metaKey && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 0.5 && e.deltaMode === 0 && Math.abs(e.deltaY) < 30) {
        useEditor.getState().setView({ x: v.x - e.deltaX, y: v.y - e.deltaY });
        return;
      }
      const f = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
      const zoom = Math.max(0.25, Math.min(6, v.zoom * f));
      const mx = e.clientX - r.left;
      const my = e.clientY - r.top;
      useEditor.getState().setView({ zoom, x: mx - ((mx - v.x) * zoom) / v.zoom, y: my - ((my - v.y) * zoom) / v.zoom });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, .cm-editor, [contenteditable]")) return;
      const st = useEditor.getState();
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === "Escape") {
        if (st.wiring) st.setWiring(null);
        else st.select(null);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (st.selection) {
          e.preventDefault();
          st.deleteSelection();
        }
      } else if ((e.key === "r" || e.key === "R") && !mod) {
        if (st.selection?.kind === "part") st.rotatePart(st.selection.id);
      } else if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) st.redo();
        else st.undo();
      } else if (mod && e.key.toLowerCase() === "u") {
        e.preventDefault();
        const b = st.activeBoard;
        if (b) void import("@/lib/controller").then((m) => m.uploadFirmware(b));
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        st.redo();
      } else if (mod && e.key.toLowerCase() === "d") {
        if (st.selection?.kind === "part") {
          e.preventDefault();
          st.duplicatePart(st.selection.id);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // live multimeter refresh while hovering a pin during simulation
  useEffect(() => {
    if (!running || !hover) return;
    const t = setInterval(() => force((n) => n + 1), 150);
    return () => clearInterval(t);
  }, [running, hover]);

  const sortedParts = useMemo(() => [...project.parts].sort((a, b) => (getDef(a.type)?.layer ?? 2) - (getDef(b.type)?.layer ?? 2)), [project.parts]);

  const partMap = useMemo(() => new Map(project.parts.map((p) => [p.id, p])), [project.parts]);
  const pinXY = useCallback(
    (part: string, pin: string): { p: Pt; d: Pt } | null => {
      const pt = partMap.get(part);
      const def = pt && getDef(pt.type);
      if (!pt || !def) return null;
      const p = pinPos(pt, def, pin);
      return p ? { p, d: pinDir(pt, def, pin) } : null;
    },
    [partMap],
  );

  // set of connected pins (for dots)
  const connected = useMemo(() => {
    const s = new Set<string>();
    for (const w of project.wires) {
      s.add(`${w.a.part}|${w.a.pin}`);
      s.add(`${w.b.part}|${w.b.pin}`);
    }
    return s;
  }, [project.wires]);

  /** insert a bend point where the wire was clicked (keeps a smooth wire smooth) */
  const addBend = (id: string, w: Pt) => {
    const st = useEditor.getState();
    const wire = st.project.wires.find((x) => x.id === id);
    if (!wire) return;
    const a = pinXY(wire.a.part, wire.a.pin);
    const b = pinXY(wire.b.part, wire.b.pin);
    if (!a || !b) return;
    const shape = shapeOf(wire);
    const idx = insertIndex(a.p, b.p, wire.pts, a.d, b.d, shape, w);
    const pts = [...wire.pts];
    pts.splice(idx, 0, { x: snap(w.x, 5), y: snap(w.y, 5) });
    st.updateWire(id, { pts, shape });
    st.select({ kind: "wire", id });
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const st = useEditor.getState();
    if (st.wiring) return;
    // pointer capture (from dragging a handle) retargets events to the svg: hit-test what's really under the cursor
    const t = (document.elementFromPoint(e.clientX, e.clientY) ?? e.target) as Element;
    const wpt = t.closest("[data-wpt]");
    if (wpt) {
      // double-click a bend point to remove it
      const [id, idx] = (wpt.getAttribute("data-wpt") || "").split("|");
      const wire = st.project.wires.find((x) => x.id === id);
      if (wire) st.updateWire(id, { pts: wire.pts.filter((_, i) => i !== Number(idx)), shape: shapeOf(wire) });
      return;
    }
    const wireEl = t.closest("[data-wire]");
    if (wireEl) addBend(wireEl.getAttribute("data-wire")!, toWorld(e.clientX, e.clientY));
  };

  const zoomBy = (f: number) => {
    const v = useEditor.getState().view;
    const r = svgRef.current?.getBoundingClientRect();
    const cx = (r?.width ?? 800) / 2;
    const cy = (r?.height ?? 600) / 2;
    const z = Math.max(0.25, Math.min(6, v.zoom * f));
    useEditor.getState().setView({ zoom: z, x: cx - ((cx - v.x) * z) / v.zoom, y: cy - ((cy - v.y) * z) / v.zoom });
  };

  const onPointerDown = (e: React.PointerEvent, ignoreControls = false) => {
    if (e.button === 2) return;
    const t = e.target as Element;
    if (!ignoreControls && t.closest("[data-control]")) return;
    const st = useEditor.getState();
    const w = toWorld(e.clientX, e.clientY);
    const pinEl = t.closest("[data-pin]");
    if (pinEl) {
      e.stopPropagation();
      const [part, pin] = (pinEl.getAttribute("data-pin") || "").split("|");
      if (st.wiring) {
        if (st.wiring.from.part !== part || st.wiring.from.pin !== pin) st.addWire(st.wiring.from, { part, pin }, st.wiring.pts);
        st.setWiring(null);
      } else st.setWiring({ from: { part, pin }, pts: [] });
      return;
    }
    const wpt = t.closest("[data-wpt]");
    if (wpt) {
      const [id, idx] = (wpt.getAttribute("data-wpt") || "").split("|");
      st.snapshot();
      drag.current = { kind: "wpt", id, idx: Number(idx) };
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
      return;
    }
    if (st.wiring) {
      st.setWiring({ ...st.wiring, pts: [...st.wiring.pts, { x: snap(w.x), y: snap(w.y) }] });
      return;
    }
    const wireEl = t.closest("[data-wire]");
    if (wireEl) {
      const id = wireEl.getAttribute("data-wire")!;
      st.select({ kind: "wire", id });
      if (e.altKey) addBend(id, w);
      return;
    }
    const partEl = t.closest("[data-part]");
    if (partEl) {
      const id = partEl.getAttribute("data-part")!;
      const part = st.project.parts.find((p) => p.id === id);
      if (!part) return;
      st.select({ kind: "part", id });
      drag.current = { kind: "part", id, dx: w.x - part.x, dy: w.y - part.y, moved: false, sx: e.clientX, sy: e.clientY };
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
      return;
    }
    st.select(null);
    drag.current = { kind: "pan", sx: e.clientX, sy: e.clientY, vx: st.view.x, vy: st.view.y, moved: false };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const w = toWorld(e.clientX, e.clientY);
    const st = useEditor.getState();
    if (st.wiring) setMouse(w);
    const d = drag.current;
    if (!d) return;
    if (d.kind === "pan") {
      d.moved = true;
      st.setView({ x: d.vx + e.clientX - d.sx, y: d.vy + e.clientY - d.sy });
    } else if (d.kind === "part") {
      if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 3) return;
      if (!d.moved) {
        st.snapshot();
        d.moved = true;
      }
      st.movePart(d.id, w.x - d.dx, w.y - d.dy);
    } else if (d.kind === "wpt") {
      const wire = st.project.wires.find((x) => x.id === d.id);
      if (!wire) return;
      const pts = wire.pts.map((p, i) => (i === d.idx ? { x: snap(w.x, 5), y: snap(w.y, 5) } : p));
      st.updateWire(d.id, { pts }, false);
    }
  };

  const onPointerUp = () => {
    drag.current = null;
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const type = e.dataTransfer.getData("application/x-iot-part");
    const def = type && getDef(type);
    if (!def) return;
    const w = toWorld(e.clientX, e.clientY);
    useEditor.getState().addPart(type, w.x - def.w / 2, w.y - def.h / 2);
  };

  const onContext = (e: React.MouseEvent) => {
    e.preventDefault();
    const st = useEditor.getState();
    if (st.wiring) {
      st.setWiring(null);
      return;
    }
    const partEl = (e.target as Element).closest("[data-part]");
    if (partEl) st.rotatePart(partEl.getAttribute("data-part")!);
  };

  // hovered pin info (with live voltage while running)
  const hoverInfo = useMemo(() => {
    if (!hover) return null;
    const part = partMap.get(hover.part);
    const def = part && getDef(part.type);
    const pin = def?.pins.find((p) => p.id === hover.pin);
    if (!part || !def || !pin) return null;
    let live = "";
    const sim = getSim();
    if (running && sim) {
      const s = sim.sigOf(hover.part, hover.pin);
      if (s.strength === 0 || Number.isNaN(s.v)) live = "floating (not driven)";
      else {
        live = `${s.v.toFixed(2)} V`;
        if (s.conflict) live += " ⚡ SHORT";
        if (s.freq && s.duty !== undefined) live += ` · ${s.servoUs ? `servo ${Math.round(s.servoUs)} µs` : `${Math.round(s.freq)} Hz, ${Math.round(s.duty * 100)}% duty`}`;
        else if (s.duty !== undefined) live += ` · PWM ${Math.round(s.duty * 100)}%`;
        if (s.strength === 1) live += " (via resistor/pull)";
      }
    }
    return { name: def.name, pin, live };
  }, [hover, partMap, running]);

  const wirePreview = useMemo(() => {
    if (!wiring) return null;
    const a = pinXY(wiring.from.part, wiring.from.pin);
    if (!a) return null;
    const end = hover ? { x: hover.x, y: hover.y } : { x: snap(mouse.x), y: snap(mouse.y) };
    return wirePath(a.p, end, wiring.pts, a.d, { x: 0, y: 0 }, "curve");
  }, [wiring, mouse, hover, pinXY]);

  return (
    <div className="relative h-full w-full overflow-hidden" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
      <svg
        ref={svgRef}
        className="h-full w-full select-none touch-none"
        onPointerDown={(e) => onPointerDown(e)}
        onPointerDownCapture={(e) => {
          // in build mode (not simulating) interactive controls don't steal the drag
          if (!useSim.getState().running && (e.target as Element).closest("[data-control]") && !(e.target as Element).closest("[data-pin]")) {
            e.stopPropagation();
            onPointerDown(e, true);
          }
        }}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onContextMenu={onContext}
        onDoubleClick={onDoubleClick}
        style={{ cursor: wiring ? "crosshair" : "default" }}
      >
        <GlobalDefs />
        <defs>
          <pattern id="gridMinor" width={10} height={10} patternUnits="userSpaceOnUse" patternTransform={`translate(${view.x} ${view.y}) scale(${view.zoom})`}>
            <path d="M10 0 H0 V10" fill="none" stroke="rgba(255,255,255,0.10)" strokeWidth={0.5 / Math.max(0.6, view.zoom * 0.6)} />
          </pattern>
          <pattern id="gridMajor" width={50} height={50} patternUnits="userSpaceOnUse" patternTransform={`translate(${view.x} ${view.y}) scale(${view.zoom})`}>
            <path d="M50 0 H0 V50" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth={0.9 / Math.max(0.6, view.zoom * 0.6)} />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="#868c93" />
        {view.zoom > 0.45 && <rect width="100%" height="100%" fill="url(#gridMinor)" />}
        <rect width="100%" height="100%" fill="url(#gridMajor)" />
        <g transform={`translate(${view.x} ${view.y}) scale(${view.zoom})`}>
          {sortedParts.map((p) => (
            <PartView key={p.id} part={p} selected={selection?.kind === "part" && selection.id === p.id} />
          ))}
          {project.wires.map((w) => {
            const a = pinXY(w.a.part, w.a.pin);
            const b = pinXY(w.b.part, w.b.pin);
            if (!a || !b) return null;
            return <WireView key={w.id} w={w} a={a.p} b={b.p} da={a.d} db={b.d} selected={selection?.kind === "wire" && selection.id === w.id} current={0} />;
          })}
          {wirePreview && <path d={wirePreview} stroke={useEditor.getState().wireColor ?? "#fbc02d"} strokeWidth={3} strokeDasharray="6 4" fill="none" style={{ pointerEvents: "none" }} />}
          {wiring?.pts.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={2.5} fill="#fbc02d" style={{ pointerEvents: "none" }} />)}
          {/* pin hit targets */}
          {sortedParts.map((p) => {
            const def = getDef(p.type);
            if (!def) return null;
            const big = def.pins.length > 60;
            return (
              <g key={p.id}>
                {def.pins.map((pin) => {
                  const pos = pinPos(p, def, pin.id)!;
                  const k = `${p.id}|${pin.id}`;
                  const isHover = hover?.part === p.id && hover.pin === pin.id;
                  const isFrom = wiring?.from.part === p.id && wiring.from.pin === pin.id;
                  return (
                    <g key={pin.id}>
                      {connected.has(k) && !big && <circle cx={pos.x} cy={pos.y} r={1.6} fill="#2e7d32" style={{ pointerEvents: "none" }} />}
                      <circle
                        data-pin={k}
                        cx={pos.x}
                        cy={pos.y}
                        r={big ? 3.6 : 4.2}
                        fill={isHover || isFrom ? "rgba(34,197,94,0.35)" : "transparent"}
                        stroke={isHover || isFrom ? "#16a34a" : "none"}
                        strokeWidth={1.2}
                        style={{ cursor: "crosshair" }}
                        onPointerEnter={(e) => {
                          const r = svgRef.current!.getBoundingClientRect();
                          setHover({ part: p.id, pin: pin.id, x: pos.x, y: pos.y, sx: e.clientX - r.left, sy: e.clientY - r.top });
                        }}
                        onPointerLeave={() => setHover((h) => (h?.part === p.id && h.pin === pin.id ? null : h))}
                      />
                    </g>
                  );
                })}
              </g>
            );
          })}
        </g>
      </svg>
      {hover && hoverInfo && (
        <div
          className="pointer-events-none absolute z-20 max-w-xs rounded-md border border-white/10 bg-zinc-900/95 px-2.5 py-1.5 text-xs text-zinc-100 shadow-xl"
          style={{ left: hover.sx + 14, top: hover.sy + 14 }}
        >
          <div className="font-semibold">
            {hoverInfo.pin.label} <span className="font-normal text-zinc-400">· {hoverInfo.name}</span>
          </div>
          {hoverInfo.pin.desc && <div className="text-zinc-300">{hoverInfo.pin.desc}</div>}
          {hoverInfo.live && <div className="mt-0.5 font-mono text-emerald-300">⚡ {hoverInfo.live}</div>}
          {!wiring && <div className="mt-0.5 text-zinc-500">click to start a wire</div>}
        </div>
      )}
      {running && <StaleBanner />}
      <div className="absolute bottom-3 right-3 z-10 flex items-center gap-0.5 rounded-lg border border-white/10 bg-zinc-900/85 p-0.5 shadow-lg backdrop-blur">
        <IconButton label="Zoom out" side="top" onClick={() => zoomBy(1 / 1.2)}>
          −
        </IconButton>
        <button
          onClick={() => zoomBy(1 / view.zoom)}
          title="Reset to 100%"
          className="h-8 w-12 rounded-md font-mono text-[11px] text-zinc-400 hover:bg-white/[0.07] hover:text-white"
        >
          {Math.round(view.zoom * 100)}%
        </button>
        <IconButton label="Zoom in" side="top" onClick={() => zoomBy(1.2)}>
          +
        </IconButton>
        <IconButton label="Fit everything in view" side="top" onClick={fitToContent}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6">
            <path d="M1 5V1h4M15 5V1h-4M1 11v4h4M15 11v4h-4" />
            <rect x="5" y="5" width="6" height="6" rx="1" />
          </svg>
        </IconButton>
      </div>
      {wiring && (
        <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-full bg-amber-400 px-3 py-1 text-xs font-medium text-zinc-900 shadow">
          Wiring — click a pin to connect · click empty space to add a bend point · Esc / right-click to cancel
        </div>
      )}
      {project.parts.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="rounded-xl bg-zinc-900/70 px-6 py-5 text-center text-zinc-200 shadow-2xl backdrop-blur">
            <div className="text-lg font-semibold">Your workbench is empty</div>
            <div className="mt-1 text-sm text-zinc-400">Press the + button (or A) to add a microcontroller and parts, or open an example from the header.</div>
          </div>
        </div>
      )}
    </div>
  );
}

function StaleBanner() {
  const project = useEditor((s) => s.project);
  const busy = useSim((s) => !!s.upload && (s.upload.phase === "compiling" || s.upload.phase === "uploading"));
  const stale = project.parts.filter((p) => {
    const def = getDef(p.type);
    if (!def?.board || project.sources?.[p.id]) return false;
    const fw = project.firmware?.[p.id];
    const code = project.code[p.id] ?? def.board.defaultSketch;
    return !fw || fw.kind === "native" || fw.code !== code;
  });
  if (!stale.length || busy) return null;
  const b = stale[0];
  return (
    <div className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-3 rounded-full border border-amber-400/40 bg-zinc-900/95 px-4 py-1.5 text-xs text-amber-200 shadow-xl">
      ⚠ {getDef(b.type)?.name} is running its installed firmware — your code edits aren&apos;t uploaded yet.
      <button
        onClick={() => {
          useEditor.getState().setActiveBoard(b.id);
          useEditor.getState().setBottom("code");
          void import("@/lib/controller").then((m) => m.uploadFirmware(b.id));
        }}
        className="rounded-full bg-teal-500 px-3 py-0.5 font-semibold text-white hover:bg-teal-400"
      >
        ➜ Upload now
      </button>
    </div>
  );
}

export function fitToContent() {
  const st = useEditor.getState();
  const parts = st.project.parts;
  const el = document.querySelector("svg.select-none") as SVGSVGElement | null;
  if (!parts.length || !el) return;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of parts) {
    const def = getDef(p.type);
    if (!def) continue;
    const s = partSize(def, p.rot);
    x0 = Math.min(x0, p.x - 20);
    y0 = Math.min(y0, p.y - 30);
    x1 = Math.max(x1, p.x + s.w + 20);
    y1 = Math.max(y1, p.y + s.h + 20);
  }
  const r = el.getBoundingClientRect();
  const zoom = Math.max(0.3, Math.min(3, Math.min(r.width / (x1 - x0), r.height / (y1 - y0)) * 0.92));
  st.setView({ zoom, x: (r.width - (x1 - x0) * zoom) / 2 - x0 * zoom, y: (r.height - (y1 - y0) * zoom) / 2 - y0 * zoom });
}

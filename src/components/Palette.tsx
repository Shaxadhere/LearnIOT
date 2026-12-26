"use client";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { allDefs, CATEGORIES } from "@/parts";
import type { PartDef, PartInstance } from "@/lib/types";
import { useEditor } from "@/lib/store";
import { GlobalDefs } from "@/parts/svg";

const Thumb = memo(function Thumb({ def }: { def: PartDef }) {
  const pad = def.pad ?? {};
  const x0 = -(pad.l ?? 0) - 6;
  const y0 = -(pad.t ?? 0) - 10;
  const w = def.w + (pad.l ?? 0) + (pad.r ?? 0) + 12;
  const h = Math.max(def.h, 1) + (pad.t ?? 0) + (pad.b ?? 0) + 18;
  const props: PartInstance["props"] = {};
  for (const p of def.props ?? []) props[p.key] = p.default;
  const part: PartInstance = { id: "thumb", type: def.type, x: 0, y: 0, rot: 0, props };
  return (
    <svg viewBox={`${x0} ${y0} ${w} ${h}`} className="h-12 w-12 shrink-0" preserveAspectRatio="xMidYMid meet" style={{ pointerEvents: "none" }}>
      {def.render({ part, vis: {}, running: false, setProp: () => {} })}
    </svg>
  );
});

export default function Palette({ onClose }: { onClose?: () => void }) {
  const [q, setQ] = useState("");
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [ghost, setGhost] = useState<{ def: PartDef; x: number; y: number } | null>(null);
  const dragRef = useRef<{ def: PartDef; sx: number; sy: number; active: boolean } | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // pointer-based drag & drop (works with mouse, pen and touch)
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      if (!d.active && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 5) return;
      d.active = true;
      setGhost({ def: d.def, x: e.clientX, y: e.clientY });
    };
    const up = (e: PointerEvent) => {
      const d = dragRef.current;
      dragRef.current = null;
      setGhost(null);
      if (!d?.active) return;
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const svg = el?.closest("svg.select-none") as SVGSVGElement | null;
      if (!svg) return;
      const r = svg.getBoundingClientRect();
      const v = useEditor.getState().view;
      const wx = (e.clientX - r.left - v.x) / v.zoom;
      const wy = (e.clientY - r.top - v.y) / v.zoom;
      useEditor.getState().addPart(d.def.type, wx - d.def.w / 2, wy - d.def.h / 2);
      onCloseRef.current?.();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, []);
  const defs = useMemo(() => allDefs(), []);
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return defs;
    return defs.filter((d) => `${d.name} ${d.type} ${d.keywords ?? ""} ${d.description}`.toLowerCase().includes(s));
  }, [defs, q]);

  const addCenter = (type: string) => {
    const el = document.querySelector("svg.select-none") as SVGSVGElement | null;
    const st = useEditor.getState();
    const r = el?.getBoundingClientRect();
    const v = st.view;
    const def = defs.find((d) => d.type === type)!;
    const cx = r ? (r.width / 2 - v.x) / v.zoom : 200;
    const cy = r ? (r.height / 2 - v.y) / v.zoom : 200;
    const n = st.project.parts.length % 5;
    st.addPart(type, cx - def.w / 2 + (n - 2) * 20, cy - def.h / 2 + (n - 2) * 20);
    onClose?.();
  };

  return (
    <div className="flex h-full flex-col">
      <svg width={0} height={0} className="absolute">
        <GlobalDefs />
      </svg>
      <div className="border-b border-white/5 p-3">
        <div className="mb-2 flex items-center justify-between">
          <div className="text-sm font-semibold text-zinc-100">Add component</div>
          {onClose && (
            <button onClick={onClose} aria-label="Close" className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 hover:bg-white/10 hover:text-white">
              ✕
            </button>
          )}
        </div>
        <div className="mb-2 text-[11px] text-zinc-500">Drag onto the workbench, or double-click to drop it in the middle.</div>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search parts… (e.g. motion, servo, oled)"
          className="w-full rounded-md border border-white/10 bg-zinc-900 px-2.5 py-1.5 text-sm text-zinc-100 outline-none placeholder:text-zinc-500 focus:border-sky-500"
        />
      </div>
      <div className="flex-1 overflow-y-auto px-2 pb-4">
        {CATEGORIES.map((cat) => {
          const items = filtered.filter((d) => d.category === cat.id);
          if (!items.length) return null;
          const isClosed = closed[cat.id] && !q;
          return (
            <div key={cat.id} className="mt-2">
              <button
                onClick={() => setClosed((c) => ({ ...c, [cat.id]: !c[cat.id] }))}
                className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-xs font-semibold text-zinc-300 hover:bg-white/5"
              >
                <span>{cat.icon}</span>
                <span className="flex-1">{cat.label}</span>
                <span className="text-zinc-500">{items.length}</span>
                <span className="text-zinc-500">{isClosed ? "▸" : "▾"}</span>
              </button>
              {!isClosed && (
                <div className="mt-1 grid grid-cols-1 gap-1">
                  {items.map((d) => (
                    <div
                      key={d.type}
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        e.preventDefault();
                        dragRef.current = { def: d, sx: e.clientX, sy: e.clientY, active: false };
                      }}
                      onDoubleClick={() => addCenter(d.type)}
                      title={`${d.description}\n\nDrag onto the workbench (or double-click).`}
                      className="group flex cursor-grab touch-none select-none items-center gap-2.5 rounded-md border border-transparent bg-zinc-900/60 p-1.5 hover:border-sky-500/40 hover:bg-zinc-800 active:cursor-grabbing"
                    >
                      <div className="flex h-12 w-12 items-center justify-center rounded bg-zinc-700/40">
                        <Thumb def={d} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-medium text-zinc-100">{d.name}</div>
                        <div className="line-clamp-2 text-[11px] leading-tight text-zinc-500">{d.description}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {ghost && (
        <div className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-1/2 rounded-lg border border-sky-400/60 bg-zinc-900/80 p-1.5 shadow-2xl" style={{ left: ghost.x, top: ghost.y }}>
          <div className="flex items-center gap-2">
            <Thumb def={ghost.def} />
            <span className="pr-1 text-xs font-medium text-zinc-100">{ghost.def.name}</span>
          </div>
        </div>
      )}
    </div>
  );
}

"use client";
import dynamic from "next/dynamic";
import { useRef } from "react";
import { useEditor, type BottomTab } from "@/lib/store";
import { useSim } from "@/lib/simStore";
import SerialMonitor from "./SerialMonitor";
import DeviceLogs from "./DeviceLogs";
import { getDef } from "@/parts";

const CodeEditor = dynamic(() => import("./CodeEditor"), { ssr: false, loading: () => <div className="p-4 text-sm text-zinc-500">Loading editor…</div> });

function Problems() {
  const running = useSim((s) => s.running);
  const problems = useSim((s) => s.problems);
  const design = useSim((s) => s.design);
  const project = useEditor((s) => s.project);
  const list = Object.values(running ? problems : design).sort((a, b) => ["error", "warn", "info"].indexOf(a.level) - ["error", "warn", "info"].indexOf(b.level));
  const name = (id?: string) => {
    const p = project.parts.find((x) => x.id === id);
    return p ? getDef(p.type)?.name : "";
  };
  if (!list.length)
    return (
      <div className="flex h-full items-center justify-center text-sm text-emerald-400">
        ✓ No problems detected {running ? "while running" : "in the wiring"}.
      </div>
    );
  return (
    <div className="h-full overflow-y-auto p-2">
      {!running && <div className="px-2 pb-2 text-xs text-zinc-500">Design check (as if the boards were powered). Press ▶ Run for live checks.</div>}
      {list.map((p) => (
        <button
          key={p.id}
          onClick={() => {
            if (p.part) useEditor.getState().select({ kind: "part", id: p.part });
            if (p.id.includes(":compile-")) useEditor.getState().setBottom("code");
          }}
          className="mb-1 flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-white/5"
        >
          <span className={p.level === "error" ? "text-red-400" : p.level === "warn" ? "text-amber-400" : "text-sky-400"}>{p.level === "error" ? "✖" : p.level === "warn" ? "⚠" : "ℹ"}</span>
          <span className="min-w-[8rem] text-zinc-400">{name(p.part)}</span>
          <span className="flex-1 text-zinc-200">{p.msg}</span>
        </button>
      ))}
    </div>
  );
}

export default function BottomPanel() {
  const tab = useEditor((s) => s.bottomTab);
  const open = useEditor((s) => s.bottomOpen);
  const h = useEditor((s) => s.bottomH);
  const setBottom = useEditor((s) => s.setBottom);
  const setOpen = useEditor((s) => s.setBottomOpen);
  const running = useSim((s) => s.running);
  const counts = {
    e: useSim((s) => Object.values(s.running ? s.problems : s.design).filter((p) => p.level === "error").length),
    w: useSim((s) => Object.values(s.running ? s.problems : s.design).filter((p) => p.level === "warn").length),
  };
  const logCount = useSim((s) => s.logs.length);
  const drag = useRef<{ y: number; h: number } | null>(null);

  const tabs: { id: BottomTab; label: React.ReactNode }[] = [
    { id: "code", label: "</> Code" },
    { id: "serial", label: "⌨ Serial Monitor" },
    {
      id: "logs",
      label: (
        <>
          📡 Device Logs {logCount > 0 && <span className="ml-1 rounded-full bg-zinc-700 px-1.5 text-[10px]">{logCount > 999 ? "999+" : logCount}</span>}
        </>
      ),
    },
    {
      id: "problems",
      label: (
        <>
          Problems
          {counts.e > 0 && <span className="ml-1 rounded-full bg-red-500 px-1.5 text-[10px] text-white">{counts.e}</span>}
          {counts.w > 0 && <span className="ml-1 rounded-full bg-amber-500 px-1.5 text-[10px] text-zinc-900">{counts.w}</span>}
        </>
      ),
    },
  ];

  return (
    <div className="flex flex-col border-t border-white/10 bg-[#121419]" style={{ height: open ? h : 34 }}>
      <div
        className="h-1 cursor-row-resize bg-transparent hover:bg-sky-500/50"
        onPointerDown={(e) => {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { y: e.clientY, h };
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          useEditor.getState().setBottomH(drag.current.h + drag.current.y - e.clientY);
          if (!open) setOpen(true);
        }}
        onPointerUp={() => (drag.current = null)}
      />
      <div className="flex items-center gap-1 border-b border-white/5 px-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => (tab === t.id && open ? setOpen(false) : setBottom(t.id))}
            className={`flex items-center rounded-t-md px-3 py-1.5 text-xs font-medium ${tab === t.id && open ? "bg-zinc-800 text-white" : "text-zinc-400 hover:text-zinc-200"}`}
          >
            {t.label}
          </button>
        ))}
        <div className="flex-1" />
        {running && <span className="mr-2 animate-pulse text-[11px] text-emerald-400">● simulation running</span>}
        <button onClick={() => setOpen(!open)} className="px-2 text-zinc-400 hover:text-zinc-200" title={open ? "Collapse" : "Expand"}>
          {open ? "▾" : "▴"}
        </button>
      </div>
      {open && (
        <div className="min-h-0 flex-1">
          {tab === "code" && <CodeEditor />}
          {tab === "serial" && <SerialMonitor />}
          {tab === "logs" && <DeviceLogs />}
          {tab === "problems" && <Problems />}
        </div>
      )}
    </div>
  );
}

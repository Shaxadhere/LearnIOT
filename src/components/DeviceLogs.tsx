"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSim } from "@/lib/simStore";
import { useEditor } from "@/lib/store";
import { getDef } from "@/parts";

const DIR: Record<string, { icon: string; cls: string; title: string }> = {
  tx: { icon: "▶", cls: "text-emerald-400", title: "data transmitted by the device" },
  rx: { icon: "◀", cls: "text-sky-400", title: "data received by the device" },
  evt: { icon: "●", cls: "text-amber-300", title: "state change" },
  info: { icon: "ℹ", cls: "text-zinc-400", title: "info" },
  warn: { icon: "⚠", cls: "text-amber-400", title: "warning" },
  err: { icon: "✖", cls: "text-red-400", title: "error" },
};

const HUES = [200, 140, 30, 280, 340, 90, 0, 170, 50, 250];

export default function DeviceLogs() {
  const logs = useSim((s) => s.logs);
  const paused = useSim((s) => s.logsPaused);
  const running = useSim((s) => s.running);
  const project = useEditor((s) => s.project);
  const [filter, setFilter] = useState("all");
  const [q, setQ] = useState("");
  const [auto, setAuto] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  const hue = useMemo(() => {
    const m = new Map<string, number>();
    project.parts.forEach((p, i) => m.set(p.id, HUES[i % HUES.length]));
    return m;
  }, [project.parts]);
  const shown = useMemo(() => {
    const s = q.toLowerCase();
    return logs.filter((l) => (filter === "all" || l.part === filter) && (!s || l.msg.toLowerCase().includes(s) || l.name.toLowerCase().includes(s))).slice(-800);
  }, [logs, filter, q]);
  useEffect(() => {
    if (auto && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [shown, auto]);
  const devices = useMemo(() => {
    const ids = new Set(logs.map((l) => l.part));
    return project.parts.filter((p) => ids.has(p.id));
  }, [logs, project.parts]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-white/5 px-3 py-1.5 text-xs">
        <select value={filter} onChange={(e) => setFilter(e.target.value)} className="rounded-md border border-white/10 bg-zinc-900 px-2 py-1 text-zinc-100 outline-none">
          <option value="all">All devices</option>
          {devices.map((p) => (
            <option key={p.id} value={p.id}>
              {getDef(p.type)?.name}
            </option>
          ))}
        </select>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter…" className="w-40 rounded-md border border-white/10 bg-zinc-900 px-2 py-1 text-zinc-100 outline-none placeholder:text-zinc-600" />
        <span className="text-zinc-500">
          <span className="text-emerald-400">▶ transmitted</span> · <span className="text-sky-400">◀ received</span> · <span className="text-amber-300">● event</span>
        </span>
        <div className="flex-1" />
        <label className="flex items-center gap-1 text-zinc-400">
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} className="accent-sky-500" /> autoscroll
        </label>
        <button onClick={() => useSim.setState({ logsPaused: !paused })} className={`rounded-md px-2 py-1 ${paused ? "bg-amber-400 text-zinc-900" : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"}`}>
          {paused ? "▶ Resume" : "❚❚ Pause"}
        </button>
        <button onClick={() => useSim.setState({ logs: [] })} className="rounded-md bg-zinc-800 px-2 py-1 text-zinc-300 hover:bg-zinc-700">
          Clear
        </button>
      </div>
      <div ref={ref} className="min-h-0 flex-1 overflow-y-auto font-mono text-[12px]">
        {!shown.length && (
          <div className="p-4 text-sm text-zinc-500">
            {running ? "No device traffic yet. Sensors log the data they transmit (I²C frames, pulses, NMEA sentences, state changes) here." : "Run the simulation to see the data every device sends and receives."}
          </div>
        )}
        <table className="w-full">
          <tbody>
            {shown.map((l) => {
              const d = DIR[l.dir] ?? DIR.info;
              const h = hue.get(l.part) ?? 200;
              return (
                <tr key={l.id} className="border-b border-white/[0.03] hover:bg-white/[0.03]">
                  <td className="w-20 whitespace-nowrap px-2 py-0.5 text-right align-top text-zinc-500">{(l.t / 1000).toFixed(3)}s</td>
                  <td className="w-44 whitespace-nowrap px-2 py-0.5 align-top">
                    <button
                      onClick={() => useEditor.getState().select({ kind: "part", id: l.part })}
                      className="max-w-[11rem] truncate rounded px-1.5 py-px text-[11px]"
                      style={{ background: `hsla(${h},70%,50%,0.15)`, color: `hsl(${h},80%,75%)` }}
                    >
                      {l.name}
                    </button>
                  </td>
                  <td className={`w-5 py-0.5 text-center align-top ${d.cls}`} title={d.title}>
                    {d.icon}
                  </td>
                  <td className={`px-2 py-0.5 align-top ${l.dir === "err" ? "text-red-300" : l.dir === "warn" ? "text-amber-200" : "text-zinc-200"}`}>{l.msg}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

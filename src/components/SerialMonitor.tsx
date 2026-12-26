"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useEditor } from "@/lib/store";
import { useSim } from "@/lib/simStore";
import { getDef } from "@/parts";
import { clearSerial, getSim, sendSerial } from "@/lib/controller";

const BAUDS = [300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 74880, 115200, 230400];
const PLOT_COLORS = ["#38bdf8", "#f472b6", "#a3e635", "#fbbf24", "#c084fc", "#fb923c"];

function Plotter({ text }: { text: string }) {
  const series = useMemo(() => {
    const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(-200);
    const rows: { label: string; v: number }[][] = [];
    for (const l of lines) {
      const parts = l.split(/[,\t ]+/).filter(Boolean);
      const row: { label: string; v: number }[] = [];
      let idx = 0;
      for (const p of parts) {
        const m = p.match(/^(?:([A-Za-z_][\w%°]*)[:=])?(-?\d+(?:\.\d+)?)/);
        if (m) row.push({ label: m[1] ?? `value ${++idx}`, v: Number(m[2]) });
      }
      if (row.length) rows.push(row);
    }
    const names = new Map<string, number[]>();
    rows.forEach((r, i) =>
      r.forEach((c) => {
        if (!names.has(c.label)) names.set(c.label, new Array(rows.length).fill(NaN));
        names.get(c.label)![i] = c.v;
      }),
    );
    return [...names.entries()].slice(0, 6);
  }, [text]);
  if (!series.length) return <div className="flex h-full items-center justify-center text-sm text-zinc-500">Print numbers (e.g. Serial.println(value) or &quot;temp:23.5 hum:40&quot;) to plot them.</div>;
  const all = series.flatMap(([, v]) => v.filter(Number.isFinite));
  let lo = Math.min(...all);
  let hi = Math.max(...all);
  if (hi - lo < 1e-9) {
    hi += 1;
    lo -= 1;
  }
  const W = 1000;
  const H = 300;
  const n = series[0][1].length;
  return (
    <div className="flex h-full flex-col p-2">
      <div className="mb-1 flex flex-wrap gap-3 text-xs">
        {series.map(([name], i) => (
          <span key={name} style={{ color: PLOT_COLORS[i] }}>
            ━ {name}
          </span>
        ))}
        <span className="ml-auto font-mono text-zinc-500">
          {lo.toFixed(1)} … {hi.toFixed(1)}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="min-h-0 flex-1 rounded bg-zinc-950">
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} x1={0} x2={W} y1={H * f} y2={H * f} stroke="#27272a" strokeWidth={1} />
        ))}
        {series.map(([name, vals], i) => {
          let d = "";
          vals.forEach((v, j) => {
            if (!Number.isFinite(v)) return;
            const x = (j / Math.max(1, n - 1)) * W;
            const y = H - ((v - lo) / (hi - lo)) * (H - 10) - 5;
            d += `${d ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
          });
          return <path key={name} d={d} stroke={PLOT_COLORS[i]} strokeWidth={2} fill="none" vectorEffect="non-scaling-stroke" />;
        })}
      </svg>
    </div>
  );
}

export default function SerialMonitor() {
  const project = useEditor((s) => s.project);
  const activeBoard = useEditor((s) => s.activeBoard);
  const setActiveBoard = useEditor((s) => s.setActiveBoard);
  const boards = project.parts.filter((p) => getDef(p.type)?.board);
  const board = boards.find((b) => b.id === activeBoard) ?? boards[0];
  const def = board ? getDef(board.type) : undefined;
  const chunks = useSim((s) => (board ? s.serial[board.id] : undefined));
  const monitorBaud = useSim((s) => (board ? (s.monitorBaud[board.id] ?? def?.board?.monitorBaud ?? 115200) : 115200));
  const running = useSim((s) => s.running);
  const [input, setInput] = useState("");
  const [ending, setEnding] = useState("\n");
  const [auto, setAuto] = useState(true);
  const [plot, setPlot] = useState(false);
  const [, tick] = useState(0);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (auto && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [chunks, auto]);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => tick((n) => n + 1), 800);
    return () => clearInterval(t);
  }, [running]);

  if (!board || !def) return <div className="flex h-full items-center justify-center text-sm text-zinc-500">No microcontroller on the workbench.</div>;

  const sketchBaud = running ? getSim()?.board(board.id)?.serial?.baud : undefined;
  const mismatch = running && sketchBaud && sketchBaud !== monitorBaud;
  const text = (chunks ?? []).map((c) => c.text).join("");

  const send = () => {
    if (!input && !ending) return;
    sendSerial(board.id, input + ending);
    setInput("");
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-white/5 px-3 py-1.5 text-xs">
        <select value={board.id} onChange={(e) => setActiveBoard(e.target.value)} className="rounded-md border border-white/10 bg-zinc-900 px-2 py-1 text-zinc-100 outline-none">
          {boards.map((b) => (
            <option key={b.id} value={b.id}>
              {getDef(b.type)?.name}
            </option>
          ))}
        </select>
        <div className="flex overflow-hidden rounded-md border border-white/10">
          <button onClick={() => setPlot(false)} className={`px-2 py-1 ${!plot ? "bg-sky-600 text-white" : "bg-zinc-900 text-zinc-300"}`}>
            Monitor
          </button>
          <button onClick={() => setPlot(true)} className={`px-2 py-1 ${plot ? "bg-sky-600 text-white" : "bg-zinc-900 text-zinc-300"}`}>
            📈 Plotter
          </button>
        </div>
        <div className="flex-1" />
        <label className="flex items-center gap-1 text-zinc-400">
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} className="accent-sky-500" /> autoscroll
        </label>
        <select value={ending} onChange={(e) => setEnding(e.target.value)} className="rounded-md border border-white/10 bg-zinc-900 px-2 py-1 text-zinc-100 outline-none">
          <option value="">No line ending</option>
          <option value={"\n"}>Newline</option>
          <option value={"\r"}>Carriage return</option>
          <option value={"\r\n"}>Both NL & CR</option>
        </select>
        <select
          value={monitorBaud}
          onChange={(e) => useSim.setState({ monitorBaud: { ...useSim.getState().monitorBaud, [board.id]: Number(e.target.value) } })}
          className="rounded-md border border-white/10 bg-zinc-900 px-2 py-1 text-zinc-100 outline-none"
        >
          {BAUDS.map((b) => (
            <option key={b} value={b}>
              {b} baud
            </option>
          ))}
        </select>
        <button onClick={() => clearSerial(board.id)} className="rounded-md bg-zinc-800 px-2 py-1 text-zinc-300 hover:bg-zinc-700">
          Clear
        </button>
      </div>
      {mismatch && (
        <div className="flex items-center gap-2 bg-amber-500/15 px-3 py-1 text-xs text-amber-200">
          ⚠ The sketch uses Serial.begin({sketchBaud}) but the monitor is set to {monitorBaud} baud — that&apos;s why you see garbage.
          <button
            onClick={() => useSim.setState({ monitorBaud: { ...useSim.getState().monitorBaud, [board.id]: sketchBaud! } })}
            className="rounded bg-amber-400 px-2 py-0.5 font-semibold text-zinc-900"
          >
            Switch to {sketchBaud}
          </button>
        </div>
      )}
      {plot ? (
        <div className="min-h-0 flex-1">
          <Plotter text={text.slice(-20000)} />
        </div>
      ) : (
        <div ref={ref} className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap break-all px-3 py-2 font-mono text-[12.5px] leading-[1.45] text-zinc-200">
          {!chunks?.length && <span className="text-zinc-600">{running ? "Waiting for data…" : "Press ▶ Run to power the board. Serial output appears here."}</span>}
          {chunks?.map((c, i) => (
            <span key={i} className={c.kind === "sys" ? "text-sky-400/80 italic" : c.kind === "err" ? "text-red-400" : c.kind === "in" ? "text-amber-300" : ""}>
              {c.kind === "in" ? `→ ${c.text}` : c.text.replace(/\r/g, "")}
            </span>
          ))}
        </div>
      )}
      <div className="flex gap-2 border-t border-white/5 px-3 py-1.5">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && send()}
          disabled={!running}
          placeholder={running ? `Message to ${def.name} (Enter to send)` : "Run the simulation to send data"}
          className="flex-1 rounded-md border border-white/10 bg-zinc-900 px-2.5 py-1 font-mono text-xs text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-sky-500 disabled:opacity-50"
        />
        <button onClick={send} disabled={!running} className="rounded-md bg-sky-600 px-3 py-1 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-40">
          Send
        </button>
      </div>
    </div>
  );
}

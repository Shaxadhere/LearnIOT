"use client";
import { useEffect, useMemo, useState } from "react";
import { useEditor, WIRE_COLORS } from "@/lib/store";
import { useSim } from "@/lib/simStore";
import { getDef, CATEGORIES } from "@/parts";
import type { PartDef, PartInstance, PropDef } from "@/lib/types";
import { getSim, uploadFirmware } from "@/lib/controller";

function Section({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="border-b border-white/5 px-3 py-3">
      <div className="mb-2 flex items-center justify-between">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{title}</div>
        {right}
      </div>
      {children}
    </div>
  );
}

function PropControl({ part, p }: { part: PartInstance; p: PropDef }) {
  const setProp = useEditor((s) => s.setProp);
  const v = part.props[p.key] ?? p.default;
  const env = p.group === "env";
  const set = (val: string | number | boolean) => setProp(part.id, p.key, val, !env);
  if (p.type === "momentary") {
    const on = !!v;
    return (
      <button
        onPointerDown={(e) => {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          set(true);
        }}
        onPointerUp={() => set(false)}
        onPointerCancel={() => set(false)}
        className={`w-full rounded-md border px-3 py-2 text-sm font-medium transition ${on ? "border-amber-400 bg-amber-400 text-zinc-900" : "border-white/10 bg-zinc-800 text-zinc-100 hover:bg-zinc-700"}`}
      >
        {on ? "● Holding…" : `Hold: ${p.label}`}
      </button>
    );
  }
  if (p.type === "boolean") {
    return (
      <label className="flex cursor-pointer items-center justify-between gap-2 text-sm text-zinc-200">
        <span>{p.label}</span>
        <button onClick={() => set(!v)} className={`relative h-5 w-9 rounded-full transition ${v ? "bg-sky-500" : "bg-zinc-700"}`}>
          <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition ${v ? "left-4" : "left-0.5"}`} />
        </button>
      </label>
    );
  }
  if (p.type === "select") {
    return (
      <label className="block text-sm text-zinc-200">
        <div className="mb-1 text-xs text-zinc-400">{p.label}</div>
        <select
          value={String(v)}
          onChange={(e) => {
            const opt = p.options?.find((o) => String(o.value) === e.target.value);
            set(opt ? opt.value : e.target.value);
          }}
          className="w-full rounded-md border border-white/10 bg-zinc-900 px-2 py-1.5 text-sm text-zinc-100 outline-none focus:border-sky-500"
        >
          {p.options?.map((o) => (
            <option key={String(o.value)} value={String(o.value)}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
    );
  }
  if (p.type === "slider" || (p.type === "number" && p.min !== undefined && p.max !== undefined)) {
    const min = p.min ?? 0;
    const max = p.max ?? 100;
    const num = Number(v);
    const toSlider = (x: number) => (p.log ? (Math.log10(Math.max(x, min || 1) / (min || 1)) / Math.log10(max / (min || 1))) * 1000 : x);
    const fromSlider = (s: number) => (p.log ? (min || 1) * Math.pow(max / (min || 1), s / 1000) : s);
    return (
      <label className="block text-sm text-zinc-200">
        <div className="mb-1 flex justify-between text-xs">
          <span className="text-zinc-400">{p.label}</span>
          <span className="font-mono text-sky-300">
            {Number.isInteger(num) ? num : num.toFixed(1)}
            {p.unit ? ` ${p.unit}` : ""}
          </span>
        </div>
        <input
          type="range"
          min={p.log ? 0 : min}
          max={p.log ? 1000 : max}
          step={p.log ? 1 : (p.step ?? 1)}
          value={toSlider(num)}
          onChange={(e) => {
            const raw = fromSlider(Number(e.target.value));
            const st = p.step ?? 1;
            set(p.log ? Math.round(raw) : Math.round(raw / st) * st);
          }}
          className="w-full accent-sky-500"
        />
      </label>
    );
  }
  return (
    <label className="block text-sm text-zinc-200">
      <div className="mb-1 text-xs text-zinc-400">
        {p.label}
        {p.unit ? ` (${p.unit})` : ""}
      </div>
      <input
        type={p.type === "number" ? "number" : "text"}
        value={String(v)}
        step={p.step}
        onChange={(e) => set(p.type === "number" ? Number(e.target.value) : e.target.value)}
        className="w-full rounded-md border border-white/10 bg-zinc-900 px-2 py-1.5 text-sm text-zinc-100 outline-none focus:border-sky-500"
      />
    </label>
  );
}

function useTicker(on: boolean, ms = 250) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [on, ms]);
}

function PinTable({ part, def }: { part: PartInstance; def: PartDef }) {
  const project = useEditor((s) => s.project);
  const running = useSim((s) => s.running);
  useTicker(running);
  const links = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const w of project.wires) {
      for (const [a, b] of [
        [w.a, w.b],
        [w.b, w.a],
      ]) {
        if (a.part !== part.id) continue;
        const op = project.parts.find((p) => p.id === b.part);
        const od = op && getDef(op.type);
        const label = od ? `${od.name.split(" (")[0]} · ${od.pins.find((p) => p.id === b.pin)?.label ?? b.pin}` : b.pin;
        m.set(a.pin, [...(m.get(a.pin) ?? []), label]);
      }
    }
    return m;
  }, [project, part.id]);
  const sim = getSim();
  const pins = def.pins.length > 50 ? def.pins.filter((p) => links.has(p.id)) : def.pins;
  return (
    <div className="max-h-72 overflow-y-auto rounded-md border border-white/5">
      <table className="w-full text-xs">
        <tbody>
          {pins.map((p) => {
            let live = "";
            let color = "text-zinc-500";
            if (running && sim) {
              const s = sim.sigOf(part.id, p.id);
              if (s.strength === 0 || Number.isNaN(s.v)) live = "float";
              else {
                live = `${s.v.toFixed(2)}V${s.duty !== undefined && s.freq ? ` ~${Math.round(s.duty * 100)}%` : ""}`;
                color = s.conflict ? "text-red-400" : s.v > 1.5 ? "text-emerald-300" : "text-zinc-300";
              }
            }
            const l = links.get(p.id);
            return (
              <tr key={p.id} className="border-b border-white/5 last:border-0" title={p.desc}>
                <td className="w-14 px-2 py-1 font-mono font-semibold text-zinc-200">{p.label}</td>
                <td className="px-1 py-1 text-zinc-400">{l ? l.join(", ") : <span className="text-zinc-600">—</span>}</td>
                {running && <td className={`w-20 px-2 py-1 text-right font-mono ${color}`}>{live}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function FirmwareBox({ board }: { board: string }) {
  const fw = useEditor((s) => s.project.firmware?.[board]);
  const src = useEditor((s) => s.project.sources?.[board]);
  const code = useEditor((s) => s.project.code[board]);
  const up = useSim((s) => (s.upload?.board === board ? s.upload : null));
  const busy = !!up && (up.phase === "compiling" || up.phase === "uploading");
  const pending = src ? src.dir !== fw?.dir || fw?.kind !== "native" : fw?.kind === "native" || (code !== undefined && fw?.code !== code);
  return (
    <div className="mt-3 rounded-md border border-white/10 bg-zinc-900/60 p-2.5 text-xs">
      <div className="mb-1 font-semibold text-zinc-300">Firmware in flash</div>
      {fw ? (
        <div className="text-zinc-400">
          {fw.kind === "native" ? (
            <>
              <span className="text-zinc-200">{fw.name}</span> · PlatformIO C++ · {(fw.bytes / 1024).toFixed(0)} KB
            </>
          ) : fw.factory ? (
            <>factory Blink · {fw.bytes} bytes</>
          ) : (
            <>
              sketch.ino · {fw.bytes >= 1024 ? `${(fw.bytes / 1024).toFixed(1)} KB` : `${fw.bytes} bytes`}
            </>
          )}
          {fw.uploadedAt ? <> · {new Date(fw.uploadedAt).toLocaleTimeString()}</> : null}
        </div>
      ) : (
        <div className="text-zinc-500">empty</div>
      )}
      <div className="mt-1 text-zinc-500">
        Upload source: {src ? <span className="font-mono text-zinc-300">{src.dir.split("/").slice(-2).join("/")}</span> : "the sketch in the Code tab"}
      </div>
      {pending && <div className="mt-1 text-amber-300">● The upload source differs from what&apos;s in flash.</div>}
      <button
        disabled={busy}
        onClick={() => uploadFirmware(board)}
        className="mt-2 w-full rounded-full bg-teal-600 px-3 py-1.5 font-semibold text-white hover:bg-teal-500 disabled:opacity-50"
      >
        {busy ? (up!.phase === "compiling" ? "Compiling…" : `Flashing ${Math.round(up!.progress)}%`) : "➜ Upload firmware"}
      </button>
    </div>
  );
}

function SleepBox({ board }: { board: string }) {
  const status = useSim((s) => s.boardStatus[board]);
  useTicker(status?.message === "deep sleep", 1000);
  if (status?.message !== "deep sleep") return null;
  const rt = getSim()?.board(board) as unknown as { wakeNow?: () => boolean; sleepInfo?: () => { wakeInMs: number | null; pins: number[] } | null } | undefined;
  const info = rt?.sleepInfo?.();
  return (
    <div className="mt-3 rounded-md border border-indigo-400/30 bg-indigo-500/10 p-2.5 text-xs text-indigo-200">
      <div className="font-semibold">zZ Deep sleep (~10 µA)</div>
      <div className="mt-1 text-indigo-300/80">
        {info?.wakeInMs != null ? `RTC timer wakes it in ${Math.ceil(info.wakeInMs / 1000)} s` : "No timer wake"}
        {info?.pins.length ? ` · or when GPIO ${info.pins.join(" / ")} goes HIGH` : ""}
      </div>
      <button onClick={() => rt?.wakeNow?.()} className="mt-2 w-full rounded-full bg-indigo-500 px-3 py-1 font-semibold text-white hover:bg-indigo-400">
        ⏩ Fast-forward the RTC timer (wake now)
      </button>
    </div>
  );
}

function PartInspector({ part }: { part: PartInstance }) {
  const def = getDef(part.type)!;
  const st = useEditor();
  const problems = useSim((s) => s.problems);
  const design = useSim((s) => s.design);
  const running = useSim((s) => s.running);
  const status = useSim((s) => s.boardStatus[part.id]);
  const mine = Object.values(running ? problems : design).filter((p) => p.part === part.id);
  const env = (def.props ?? []).filter((p) => p.group === "env");
  const cfg = (def.props ?? []).filter((p) => p.group === "config");
  const cat = CATEGORIES.find((c) => c.id === def.category);
  const b = def.board;
  return (
    <div>
      <div className="border-b border-white/5 px-3 py-3">
        <div className="flex items-start gap-2">
          <div className="text-xl">{cat?.icon}</div>
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-zinc-100">{def.name}</div>
            <div className="text-xs text-zinc-500">{cat?.label}</div>
          </div>
        </div>
        <p className="mt-2 text-[13px] leading-snug text-zinc-400">{def.description}</p>
        <div className="mt-3 flex gap-1.5">
          <button onClick={() => st.rotatePart(part.id)} className="rounded-md bg-zinc-800 px-2.5 py-1 text-xs text-zinc-200 hover:bg-zinc-700" title="Rotate (R)">
            ⟳ Rotate
          </button>
          <button onClick={() => st.duplicatePart(part.id)} className="rounded-md bg-zinc-800 px-2.5 py-1 text-xs text-zinc-200 hover:bg-zinc-700" title="Duplicate (Ctrl+D)">
            ⧉ Duplicate
          </button>
          <button onClick={() => st.deletePart(part.id)} className="rounded-md bg-red-500/15 px-2.5 py-1 text-xs text-red-300 hover:bg-red-500/25" title="Delete (Del)">
            ✕ Delete
          </button>
        </div>
      </div>
      {b && (
        <Section title="Microcontroller">
          <dl className="grid grid-cols-[84px_1fr] gap-y-1 text-xs">
            <dt className="text-zinc-500">MCU</dt>
            <dd className="text-zinc-200">{b.mcu}</dd>
            <dt className="text-zinc-500">Clock</dt>
            <dd className="text-zinc-200">{b.clock}</dd>
            <dt className="text-zinc-500">Memory</dt>
            <dd className="text-zinc-200">
              {b.flash} flash · {b.ram}
            </dd>
            <dt className="text-zinc-500">Logic level</dt>
            <dd className="text-zinc-200">{b.logicV} V</dd>
            <dt className="text-zinc-500">ADC</dt>
            <dd className="text-zinc-200">
              {b.adcBits}-bit, 0–{b.adcRef} V
            </dd>
            <dt className="text-zinc-500">Built-in LED</dt>
            <dd className="text-zinc-200">
              GPIO {b.ledBuiltin}
              {b.ledActiveLow ? " (active LOW)" : ""}
            </dd>
            <dt className="text-zinc-500">I²C</dt>
            <dd className="text-zinc-200">
              SDA {b.i2c.sda} · SCL {b.i2c.scl}
            </dd>
            <dt className="text-zinc-500">Wi-Fi</dt>
            <dd className="text-zinc-200">{b.wifi ? "yes (simulated network)" : "no"}</dd>
          </dl>
          <div className="mt-3 flex items-center gap-2">
            <button
              onClick={() => {
                st.setActiveBoard(part.id);
                st.setBottom("code");
              }}
              className="rounded-md bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
            >
              {"</>"} Edit code
            </button>
            <button
              onClick={() => {
                st.setActiveBoard(part.id);
                st.setBottom("serial");
              }}
              className="rounded-md bg-zinc-800 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-700"
            >
              Serial monitor
            </button>
          </div>
          <FirmwareBox board={part.id} />
          <SleepBox board={part.id} />
          {running && status && (
            <div className={`mt-2 text-xs ${status.state === "running" ? "text-emerald-400" : status.state === "booting" ? "text-sky-400" : "text-red-400"}`}>
              ● {status.state}
              {status.message ? ` — ${status.message}` : ""}
            </div>
          )}
        </Section>
      )}
      {env.length > 0 && (
        <Section title="Environment (live)" right={<span className="text-[10px] text-emerald-400">{running ? "● simulating" : "adjust any time"}</span>}>
          <div className="space-y-3">
            {env.map((p) => (
              <div key={p.key}>
                <PropControl part={part} p={p} />
                {p.hint && <div className="mt-1 text-[11px] text-zinc-500">{p.hint}</div>}
              </div>
            ))}
          </div>
        </Section>
      )}
      {cfg.length > 0 && (
        <Section title="Configuration">
          <div className="space-y-3">
            {cfg.map((p) => (
              <div key={p.key}>
                <PropControl part={part} p={p} />
                {p.hint && <div className="mt-1 text-[11px] text-zinc-500">{p.hint}</div>}
              </div>
            ))}
          </div>
        </Section>
      )}
      {mine.length > 0 && (
        <Section title="Warnings">
          <ul className="space-y-1.5">
            {mine.map((p) => (
              <li key={p.id} className={`rounded-md px-2 py-1.5 text-xs leading-snug ${p.level === "error" ? "bg-red-500/10 text-red-300" : p.level === "warn" ? "bg-amber-500/10 text-amber-200" : "bg-sky-500/10 text-sky-200"}`}>
                {p.msg}
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title={running ? "Pins · live voltages" : "Pins & connections"}>
        <PinTable part={part} def={def} />
      </Section>
      {def.specs && (
        <Section title="Datasheet">
          <dl className="grid grid-cols-[84px_1fr] gap-y-1 text-xs">
            {def.specs.voltage && (
              <>
                <dt className="text-zinc-500">Supply</dt>
                <dd className="text-zinc-200">{def.specs.voltage}</dd>
              </>
            )}
            {def.specs.current && (
              <>
                <dt className="text-zinc-500">Current</dt>
                <dd className="text-zinc-200">{def.specs.current}</dd>
              </>
            )}
            {def.specs.iface && (
              <>
                <dt className="text-zinc-500">Interface</dt>
                <dd className="text-zinc-200">{def.specs.iface}</dd>
              </>
            )}
            {def.specs.extra?.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-zinc-500">{k}</dt>
                <dd className="text-zinc-200">{v}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}
    </div>
  );
}

function WireInspector({ id }: { id: string }) {
  const st = useEditor();
  const w = st.project.wires.find((x) => x.id === id);
  if (!w) return null;
  const name = (r: { part: string; pin: string }) => {
    const p = st.project.parts.find((x) => x.id === r.part);
    const d = p && getDef(p.type);
    return `${d?.name ?? r.part} · ${d?.pins.find((x) => x.id === r.pin)?.label ?? r.pin}`;
  };
  return (
    <div>
      <Section title="Jumper wire">
        <div className="space-y-1 text-sm text-zinc-200">
          <div>{name(w.a)}</div>
          <div className="text-zinc-500">↕</div>
          <div>{name(w.b)}</div>
        </div>
      </Section>
      <Section title="Color">
        <div className="flex flex-wrap gap-1.5">
          {WIRE_COLORS.map((c) => (
            <button key={c} onClick={() => st.updateWire(id, { color: c })} className={`h-6 w-6 rounded-full border-2 ${w.color === c ? "border-sky-400" : "border-white/10"}`} style={{ background: c }} />
          ))}
        </div>
        <p className="mt-2 text-[11px] text-zinc-500">Convention: red = power, black = ground, other colors = signals.</p>
      </Section>
      <Section title="Shape">
        <div className="flex overflow-hidden rounded-md border border-white/10 text-xs">
          {(["curve", "straight"] as const).map((sh) => {
            const cur = w.shape ?? (w.pts.length ? "straight" : "curve");
            return (
              <button
                key={sh}
                onClick={() => st.updateWire(id, { shape: sh })}
                className={`flex-1 px-2 py-1.5 ${cur === sh ? "bg-sky-600 text-white" : "bg-zinc-900 text-zinc-300 hover:bg-zinc-800"}`}
              >
                {sh === "curve" ? "〰 Smooth curve" : "⌐ Straight segments"}
              </button>
            );
          })}
        </div>
        <div className="mt-2 text-xs text-zinc-400">
          {w.pts.length} bend point{w.pts.length === 1 ? "" : "s"}
        </div>
        <ul className="mt-1.5 space-y-1 text-[11px] text-zinc-500">
          <li>• Double-click the wire to add a bend point where you clicked.</li>
          <li>• Drag a white handle to reshape the wire.</li>
          <li>• Double-click a handle to remove that point.</li>
        </ul>
        {w.pts.length > 0 && (
          <button onClick={() => st.updateWire(id, { pts: [] })} className="mt-2 rounded-md bg-zinc-800 px-2.5 py-1 text-xs text-zinc-200 hover:bg-zinc-700">
            Remove all bend points
          </button>
        )}
      </Section>
      <div className="px-3 py-3">
        <button onClick={() => st.deleteWire(id)} className="rounded-md bg-red-500/15 px-3 py-1.5 text-xs text-red-300 hover:bg-red-500/25">
          ✕ Delete wire
        </button>
      </div>
    </div>
  );
}

function Overview() {
  const project = useEditor((s) => s.project);
  const wireColor = useEditor((s) => s.wireColor);
  return (
    <div>
      <Section title="Project">
        <div className="text-sm text-zinc-200">{project.name}</div>
        <div className="mt-1 text-xs text-zinc-500">
          {project.parts.length} parts · {project.wires.length} wires
        </div>
      </Section>
      <Section title="New wire color">
        <div className="flex flex-wrap gap-1.5">
          <button
            onClick={() => useEditor.setState({ wireColor: null })}
            className={`h-6 rounded-full border-2 px-2 text-[10px] text-zinc-300 ${wireColor === null ? "border-sky-400" : "border-white/10"}`}
          >
            auto
          </button>
          {WIRE_COLORS.map((c) => (
            <button key={c} onClick={() => useEditor.setState({ wireColor: c })} className={`h-6 w-6 rounded-full border-2 ${wireColor === c ? "border-sky-400" : "border-white/10"}`} style={{ background: c }} />
          ))}
        </div>
      </Section>
      <Section title="How to build">
        <ol className="list-decimal space-y-1.5 pl-4 text-[13px] leading-snug text-zinc-400">
          <li>Press the + button (top-left of the mat, or the A key) and drag a microcontroller and some parts onto the mat.</li>
          <li>Click a pin, then another pin, to run a jumper wire. Double-click a wire to add a bend point and drag it to shape the curve.</li>
          <li>Write Arduino C++ in the Code tab — or press “Generate from wiring”.</li>
          <li>Press ▶ Run. Watch LEDs, hear buzzers, read the Serial Monitor and the Device Logs.</li>
          <li>Select a sensor to change its environment (distance, temperature, motion…) while it runs.</li>
        </ol>
      </Section>
      <Section title="Shortcuts">
        <dl className="grid grid-cols-[110px_1fr] gap-y-1 text-xs">
          {[
            ["A / + button", "add component"],
            ["R / right-click", "rotate part"],
            ["Double-click wire", "add bend point"],
            ["Del / Backspace", "delete selection"],
            ["Ctrl/⌘ + Z", "undo (⇧ to redo)"],
            ["Ctrl/⌘ + D", "duplicate"],
            ["Wheel", "zoom · drag mat to pan"],
            ["Esc", "cancel wire"],
          ].map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="font-mono text-zinc-300">{k}</dt>
              <dd className="text-zinc-500">{v}</dd>
            </div>
          ))}
        </dl>
      </Section>
    </div>
  );
}

export default function Inspector() {
  const selection = useEditor((s) => s.selection);
  const part = useEditor((s) => (s.selection?.kind === "part" ? s.project.parts.find((p) => p.id === s.selection!.id) : undefined));
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-white/5 px-3">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{selection?.kind === "wire" ? "Wire" : selection?.kind === "part" ? "Properties" : "Overview"}</span>
        <button
          onClick={() => useEditor.getState().setInspectorOpen(false)}
          aria-label="Hide properties panel"
          title="Hide properties panel"
          className="flex h-6 w-6 items-center justify-center rounded text-zinc-500 hover:bg-white/10 hover:text-zinc-200"
        >
          ⟩
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {selection?.kind === "part" && part ? <PartInspector key={part.id} part={part} /> : selection?.kind === "wire" ? <WireInspector id={selection.id} /> : <Overview />}
      </div>
    </div>
  );
}

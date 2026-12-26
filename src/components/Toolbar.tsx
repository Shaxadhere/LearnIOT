"use client";
import { useEffect, useRef, useState } from "react";
import { emptyProject, useEditor } from "@/lib/store";
import { useSim } from "@/lib/simStore";
import { restartSim, startSim, stopSim } from "@/lib/controller";
import { audio } from "@/lib/audio";
import { EXAMPLES } from "@/lib/examples";
import { fitToContent } from "./Canvas";
import { IconButton, Tip } from "./ui";
import type { Project } from "@/lib/types";

function Clock() {
  const startedAt = useSim((s) => s.startedAt);
  const [t, setT] = useState(0);
  useEffect(() => {
    const i = setInterval(() => setT(performance.now() - startedAt), 100);
    return () => clearInterval(i);
  }, [startedAt]);
  const s = t / 1000;
  return <span className="font-mono tabular-nums">{`${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`}</span>;
}

/**
 * Real browser full screen; where the browser refuses it (e.g. inside an embedded preview),
 * fall back to maximising the workspace by hiding the side and bottom panels.
 */
function useFullscreen() {
  const [fs, setFs] = useState(false);
  const [maxed, setMaxed] = useState(false);
  const saved = useRef<{ inspectorOpen: boolean; bottomOpen: boolean } | null>(null);
  useEffect(() => {
    const on = () => setFs(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const maximise = (on: boolean) => {
    const st = useEditor.getState();
    if (on) {
      saved.current = { inspectorOpen: st.inspectorOpen, bottomOpen: st.bottomOpen };
      st.setInspectorOpen(false);
      st.setBottomOpen(false);
      st.setPaletteOpen(false);
    } else if (saved.current) {
      st.setInspectorOpen(saved.current.inspectorOpen);
      st.setBottomOpen(saved.current.bottomOpen);
    }
    setMaxed(on);
  };
  const toggle = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
      return;
    }
    if (maxed) return maximise(false);
    const req = document.documentElement.requestFullscreen?.();
    if (!req) return maximise(true);
    let done = false;
    const fallback = () => {
      if (done || document.fullscreenElement) return;
      done = true;
      maximise(true);
    };
    req.catch(fallback);
    // some embedded browsers neither grant nor reject the request
    setTimeout(fallback, 400);
  };
  return [fs || maxed, toggle] as const;
}

const Divider = () => <div className="mx-1 h-5 w-px bg-white/10" />;

export default function Toolbar() {
  const running = useSim((s) => s.running);
  const uploading = useSim((s) => !!s.upload && (s.upload.phase === "compiling" || s.upload.phase === "uploading"));
  const muted = useSim((s) => s.muted);
  const volume = useSim((s) => s.volume);
  const name = useEditor((s) => s.project.name);
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const inspectorOpen = useEditor((s) => s.inspectorOpen);
  const [menu, setMenu] = useState(false);
  const [fs, toggleFs] = useFullscreen();
  const fileRef = useRef<HTMLInputElement>(null);

  const load = (p: Project) => {
    if (running) stopSim();
    useEditor.getState().setProject(structuredClone(p));
    useSim.setState({ serial: {}, logs: [] });
    setTimeout(fitToContent, 50);
  };

  const exportJson = () => {
    const p = useEditor.getState().project;
    const blob = new Blob([JSON.stringify(p, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${p.name.replace(/[^\w-]+/g, "_") || "prototype"}.iot.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <header className="relative z-30 flex h-12 shrink-0 items-center gap-1.5 border-b border-white/10 bg-[#0d0f13] px-3">
      <div className="flex items-center gap-2 pr-1">
        <div className="flex h-7 w-7 items-center justify-center rounded-md bg-gradient-to-br from-sky-400 to-violet-500 text-sm font-black text-white">⚡</div>
        <span className="hidden text-sm font-bold text-white lg:inline">LearnIOT Lab</span>
      </div>
      <Divider />
      <input
        value={name}
        onChange={(e) => useEditor.getState().mutate((p) => ({ ...p, name: e.target.value }), false)}
        aria-label="Project name"
        className="w-44 truncate rounded-md border border-transparent bg-transparent px-2 py-1 text-sm text-zinc-200 outline-none hover:border-white/10 focus:border-sky-500"
      />
      <div className="relative">
        <Tip label="Open a ready-made project">
          <button onClick={() => setMenu((m) => !m)} className="flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-zinc-300 hover:bg-white/[0.07] hover:text-white">
            📚 Examples <span className="text-zinc-500">▾</span>
          </button>
        </Tip>
        {menu && (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setMenu(false)} />
            <div className="absolute left-0 top-10 z-40 w-96 overflow-hidden rounded-lg border border-white/10 bg-zinc-900 shadow-2xl">
              {EXAMPLES.map((ex) => (
                <button
                  key={ex.id}
                  onClick={() => {
                    setMenu(false);
                    load(ex.build());
                  }}
                  className="block w-full border-b border-white/5 px-3 py-2 text-left hover:bg-white/5"
                >
                  <div className="text-sm font-medium text-zinc-100">
                    {ex.icon} {ex.title}
                  </div>
                  <div className="text-xs text-zinc-500">{ex.blurb}</div>
                </button>
              ))}
              <button
                onClick={() => {
                  setMenu(false);
                  if (confirm("Start a new empty project? (The current one stays in undo history.)")) load(emptyProject());
                }}
                className="block w-full px-3 py-2 text-left text-sm text-zinc-300 hover:bg-white/5"
              >
                ＋ New empty project
              </button>
            </div>
          </>
        )}
      </div>
      <IconButton label="Save project file" onClick={exportJson}>
        ⤓
      </IconButton>
      <IconButton label="Open project file" onClick={() => fileRef.current?.click()}>
        ⤒
      </IconButton>
      <input
        ref={fileRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          try {
            const p = JSON.parse(await f.text()) as Project;
            if (p.version !== 1 || !Array.isArray(p.parts)) throw new Error("not a project file");
            load(p);
          } catch (err) {
            alert("Could not open file: " + String(err));
          }
          e.target.value = "";
        }}
      />
      <Divider />
      <IconButton label="Undo" shortcut="⌘Z" disabled={!canUndo} onClick={() => useEditor.getState().undo()}>
        ↶
      </IconButton>
      <IconButton label="Redo" shortcut="⇧⌘Z" disabled={!canRedo} onClick={() => useEditor.getState().redo()}>
        ↷
      </IconButton>

      <div className="flex flex-1 items-center justify-center gap-2">
        {!running ? (
          <Tip label="Power the circuit on — boards run their installed firmware">
            <button
              disabled={uploading}
              onClick={() => startSim()}
              className="flex items-center gap-2 rounded-lg bg-emerald-500 px-5 py-1.5 text-sm font-bold text-white shadow-lg shadow-emerald-500/20 hover:bg-emerald-400 disabled:opacity-40"
            >
              ▶ Run
            </button>
          </Tip>
        ) : (
          <>
            <button disabled={uploading} onClick={() => stopSim()} className="flex items-center gap-2 rounded-lg bg-red-500 px-4 py-1.5 text-sm font-bold text-white hover:bg-red-400 disabled:opacity-40">
              ■ Stop
            </button>
            <IconButton label="Power-cycle everything" disabled={uploading} onClick={() => restartSim()}>
              ⟳
            </IconButton>
            <span className="ml-1 flex items-center gap-1.5 text-xs text-emerald-400">
              <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" /> powered · <Clock />
            </span>
          </>
        )}
      </div>

      <div className="group/vol flex items-center">
        <IconButton
          label={muted ? "Unmute" : "Mute"}
          onClick={() => {
            audio.setMuted(!muted);
            useSim.setState({ muted: !muted });
          }}
        >
          {muted ? "🔇" : "🔊"}
        </IconButton>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={volume}
          aria-label="Volume"
          onChange={(e) => {
            const v = Number(e.target.value);
            audio.setVolume(v);
            useSim.setState({ volume: v });
          }}
          className="w-0 accent-sky-500 opacity-0 transition-all duration-200 group-hover/vol:w-20 group-hover/vol:opacity-100 focus:w-20 focus:opacity-100"
        />
      </div>
      <IconButton label={fs ? "Exit full screen" : "Full screen"} onClick={toggleFs} active={fs}>
        {fs ? (
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6">
            <path d="M6 1v5H1M10 1v5h5M6 15v-5H1M10 15v-5h5" />
          </svg>
        ) : (
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6">
            <path d="M1 6V1h5M15 6V1h-5M1 10v5h5M15 10v5h-5" />
          </svg>
        )}
      </IconButton>
      <IconButton label={inspectorOpen ? "Hide properties panel" : "Show properties panel"} side="left" active={inspectorOpen} onClick={() => useEditor.getState().setInspectorOpen(!inspectorOpen)}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="1.5" y="2" width="13" height="12" rx="2" />
          <path d="M10 2v12" />
          {inspectorOpen && <rect x="10.6" y="2.6" width="3.3" height="10.8" fill="currentColor" stroke="none" opacity="0.5" />}
        </svg>
      </IconButton>
    </header>
  );
}

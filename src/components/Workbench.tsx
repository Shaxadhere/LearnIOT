"use client";
import "@/parts";
import { useEffect, useState } from "react";
import Toolbar from "./Toolbar";
import Palette from "./Palette";
import Canvas, { fitToContent } from "./Canvas";
import Inspector from "./Inspector";
import BottomPanel from "./BottomPanel";
import { loadSavedProject, loadUi, startAutosave, useEditor } from "@/lib/store";
import { Tip } from "./ui";
import { startDesignAnalysis, stopSim } from "@/lib/controller";
import { EXAMPLES } from "@/lib/examples";

export default function Workbench() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    loadUi();
    const saved = loadSavedProject();
    useEditor.getState().setProject(saved ?? EXAMPLES[0].build(), false);
    useEditor.setState({ past: [], future: [] });
    const unsave = startAutosave();
    const unan = startDesignAnalysis();
    if (process.env.NODE_ENV !== "production") (window as unknown as { __examples: unknown }).__examples = EXAMPLES;
    // one-time client bootstrap (localStorage) — the canvas mounts after the project is loaded
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setReady(true);
    setTimeout(fitToContent, 60);
    return () => {
      unsave();
      unan();
      stopSim(false);
    };
  }, []);

  const paletteOpen = useEditor((s) => s.paletteOpen);
  const inspectorOpen = useEditor((s) => s.inspectorOpen);

  // A toggles the component drawer, Esc closes it
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, .cm-editor, [contenteditable]") || e.metaKey || e.ctrlKey || e.altKey) return;
      const st = useEditor.getState();
      if ((e.key === "a" || e.key === "A") && !e.shiftKey) st.setPaletteOpen(!st.paletteOpen);
      else if (e.key === "Escape" && st.paletteOpen && !st.wiring) st.setPaletteOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0b0d10] text-zinc-100">
      <Toolbar />
      <div className="flex min-h-0 flex-1">
        <main className="flex min-w-0 flex-1 flex-col">
          <div className="relative min-h-0 flex-1 overflow-hidden">
            {ready && <Canvas />}
            <div className="absolute left-3 top-3 z-20">
              <Tip label="Add component" side="right" shortcut="A">
                <button
                  aria-label="Add component"
                  onClick={() => useEditor.getState().setPaletteOpen(!paletteOpen)}
                  className="flex h-11 w-11 items-center justify-center rounded-full bg-sky-500 text-white shadow-lg shadow-black/30 ring-1 ring-white/20 transition hover:scale-105 hover:bg-sky-400 active:scale-95"
                >
                  <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                    <path d="M10 4v12M4 10h12" />
                  </svg>
                </button>
              </Tip>
            </div>
            <div
              aria-hidden={!paletteOpen}
              className={`absolute bottom-0 left-0 top-0 z-30 w-72 border-r border-white/10 bg-[#121419]/97 shadow-2xl backdrop-blur transition-transform duration-200 ease-out ${paletteOpen ? "translate-x-0" : "pointer-events-none -translate-x-full"}`}
            >
              <Palette onClose={() => useEditor.getState().setPaletteOpen(false)} />
            </div>
          </div>
          <BottomPanel />
        </main>
        {inspectorOpen && (
          <aside className="w-80 shrink-0 border-l border-white/10 bg-[#121419]">
            <Inspector />
          </aside>
        )}
      </div>
    </div>
  );
}

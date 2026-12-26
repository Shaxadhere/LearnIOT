"use client";
import { create } from "zustand";
import type { PartInstance, PinRef, Project, Pt, Rot, WireInst } from "./types";
import { getDef } from "@/parts/registry";
import { snap, uid } from "./geometry";
import { ensureFirmware, firmwareFor } from "./firmware";
import type { FirmwareInfo, FirmwareSource } from "./types";

export type BottomTab = "code" | "serial" | "logs" | "problems";

export interface Selection {
  kind: "part" | "wire";
  id: string;
}

interface EditorState {
  project: Project;
  selection: Selection | null;
  view: { x: number; y: number; zoom: number };
  wiring: { from: PinRef; pts: Pt[] } | null;
  bottomTab: BottomTab;
  bottomOpen: boolean;
  bottomH: number;
  activeBoard: string | null;
  past: Project[];
  future: Project[];
  wireColor: string | null;
  paletteOpen: boolean;
  inspectorOpen: boolean;
  setPaletteOpen(open: boolean): void;
  setInspectorOpen(open: boolean): void;

  setProject(p: Project, history?: boolean): void;
  mutate(fn: (p: Project) => Project, history?: boolean): void;
  snapshot(): void;
  undo(): void;
  redo(): void;
  addPart(type: string, x: number, y: number): string | null;
  movePart(id: string, x: number, y: number): void;
  rotatePart(id: string): void;
  deleteSelection(): void;
  deletePart(id: string): void;
  duplicatePart(id: string): void;
  setProp(id: string, key: string, value: string | number | boolean, history?: boolean): void;
  addWire(a: PinRef, b: PinRef, pts: Pt[]): void;
  updateWire(id: string, patch: Partial<WireInst>, history?: boolean): void;
  deleteWire(id: string): void;
  setCode(board: string, code: string): void;
  installFirmware(board: string, fw: FirmwareInfo): void;
  setSource(board: string, src: FirmwareSource | null): void;
  select(sel: Selection | null): void;
  setView(v: Partial<EditorState["view"]>): void;
  setWiring(w: EditorState["wiring"]): void;
  setBottom(tab: BottomTab, open?: boolean): void;
  setBottomOpen(open: boolean): void;
  setBottomH(h: number): void;
  setActiveBoard(id: string | null): void;
}

export const WIRE_COLORS = ["#e53935", "#212121", "#fbc02d", "#43a047", "#1e88e5", "#fb8c00", "#8e24aa", "#ffffff", "#00acc1", "#6d4c41"];

function autoColor(p: Project, a: PinRef, b: PinRef) {
  const kinds = [a, b].map((r) => {
    const part = p.parts.find((x) => x.id === r.part);
    const def = part && getDef(part.type);
    return def?.pins.find((pp) => pp.id === r.pin);
  });
  if (kinds.some((k) => k?.kind === "gnd")) return "#212121";
  if (kinds.some((k) => k?.kind === "power")) return "#e53935";
  const palette = ["#fbc02d", "#43a047", "#1e88e5", "#fb8c00", "#8e24aa", "#00acc1", "#ffffff"];
  return palette[p.wires.length % palette.length];
}

const STORAGE_KEY = "learniot-project-v1";

export function emptyProject(): Project {
  return { version: 1, name: "Untitled prototype", parts: [], wires: [], code: {} };
}

export const useEditor = create<EditorState>((set, get) => ({
  project: emptyProject(),
  selection: null,
  view: { x: 40, y: 40, zoom: 1.6 },
  wiring: null,
  bottomTab: "code",
  bottomOpen: true,
  bottomH: 300,
  activeBoard: null,
  past: [],
  future: [],
  wireColor: null,
  paletteOpen: false,
  inspectorOpen: true,
  setPaletteOpen(open) {
    set({ paletteOpen: open });
    saveUi();
  },
  setInspectorOpen(open) {
    set({ inspectorOpen: open });
    saveUi();
  },

  setProject(p, history = true) {
    p = ensureFirmware(p);
    const s = get();
    set({
      project: p,
      past: history ? [...s.past.slice(-80), s.project] : s.past,
      future: history ? [] : s.future,
      selection: null,
      wiring: null,
      activeBoard: p.parts.find((x) => getDef(x.type)?.board)?.id ?? null,
    });
  },
  mutate(fn, history = true) {
    const s = get();
    const next = fn(s.project);
    if (next === s.project) return;
    set({ project: next, past: history ? [...s.past.slice(-80), s.project] : s.past, future: history ? [] : s.future });
  },
  snapshot() {
    const s = get();
    set({ past: [...s.past.slice(-80), s.project], future: [] });
  },
  undo() {
    const s = get();
    const prev = s.past[s.past.length - 1];
    if (!prev) return;
    set({ project: prev, past: s.past.slice(0, -1), future: [s.project, ...s.future], selection: null });
  },
  redo() {
    const s = get();
    const nxt = s.future[0];
    if (!nxt) return;
    set({ project: nxt, future: s.future.slice(1), past: [...s.past, s.project], selection: null });
  },
  addPart(type, x, y) {
    const def = getDef(type);
    if (!def) return null;
    const id = uid(type.split("-")[0].slice(0, 6) + "_");
    const props: PartInstance["props"] = {};
    for (const pd of def.props ?? []) props[pd.key] = pd.default;
    const part: PartInstance = { id, type, x: snap(x), y: snap(y), rot: 0, props };
    get().mutate((p) => ({
      ...p,
      parts: [...p.parts, part],
      code: def.board ? { ...p.code, [id]: def.board.defaultSketch } : p.code,
      // boards ship with factory firmware (Arduinos really do come with Blink installed)
      firmware: def.board ? { ...(p.firmware ?? {}), [id]: firmwareFor(def.board.defaultSketch, def, true) } : p.firmware,
    }));
    set({ selection: { kind: "part", id } });
    if (def.board && !get().activeBoard) set({ activeBoard: id });
    if (def.board) set({ activeBoard: id });
    return id;
  },
  movePart(id, x, y) {
    get().mutate((p) => ({ ...p, parts: p.parts.map((pt) => (pt.id === id ? { ...pt, x: snap(x), y: snap(y) } : pt)) }), false);
  },
  rotatePart(id) {
    get().mutate((p) => ({
      ...p,
      parts: p.parts.map((pt) => (pt.id === id ? { ...pt, rot: (((pt.rot + 90) % 360) as Rot) } : pt)),
    }));
  },
  deletePart(id) {
    get().mutate((p) => {
      const code = { ...p.code };
      delete code[id];
      const firmware = { ...(p.firmware ?? {}) };
      delete firmware[id];
      return { ...p, parts: p.parts.filter((x) => x.id !== id), wires: p.wires.filter((w) => w.a.part !== id && w.b.part !== id), code, firmware };
    });
    const s = get();
    if (s.selection?.id === id) set({ selection: null });
    if (s.activeBoard === id) set({ activeBoard: s.project.parts.find((x) => getDef(x.type)?.board)?.id ?? null });
  },
  deleteSelection() {
    const sel = get().selection;
    if (!sel) return;
    if (sel.kind === "part") get().deletePart(sel.id);
    else get().deleteWire(sel.id);
  },
  duplicatePart(id) {
    const s = get();
    const src = s.project.parts.find((p) => p.id === id);
    if (!src) return;
    const nid = get().addPart(src.type, src.x + 40, src.y + 40);
    if (!nid) return;
    get().mutate(
      (p) => ({
        ...p,
        parts: p.parts.map((pt) => (pt.id === nid ? { ...pt, props: { ...src.props }, rot: src.rot } : pt)),
        code: p.code[id] !== undefined ? { ...p.code, [nid]: p.code[id] } : p.code,
        firmware: p.firmware?.[id] ? { ...p.firmware, [nid]: p.firmware[id] } : p.firmware,
      }),
      false,
    );
  },
  setProp(id, key, value, history = true) {
    get().mutate((p) => ({ ...p, parts: p.parts.map((pt) => (pt.id === id ? { ...pt, props: { ...pt.props, [key]: value } } : pt)) }), history);
  },
  addWire(a, b, pts) {
    if (a.part === b.part && a.pin === b.pin) return;
    const p = get().project;
    if (p.wires.some((w) => (w.a.part === a.part && w.a.pin === a.pin && w.b.part === b.part && w.b.pin === b.pin) || (w.a.part === b.part && w.a.pin === b.pin && w.b.part === a.part && w.b.pin === a.pin)))
      return;
    const color = get().wireColor ?? autoColor(p, a, b);
    const w: WireInst = { id: uid("w_"), a, b, pts, color, shape: "curve" };
    get().mutate((pr) => ({ ...pr, wires: [...pr.wires, w] }));
  },
  updateWire(id, patch, history = true) {
    get().mutate((p) => ({ ...p, wires: p.wires.map((w) => (w.id === id ? { ...w, ...patch } : w)) }), history);
  },
  deleteWire(id) {
    get().mutate((p) => ({ ...p, wires: p.wires.filter((w) => w.id !== id) }));
    if (get().selection?.id === id) set({ selection: null });
  },
  setCode(board, code) {
    get().mutate((p) => ({ ...p, code: { ...p.code, [board]: code } }), false);
  },
  setSource(board, src) {
    get().mutate((p) => {
      const sources = { ...(p.sources ?? {}) };
      if (src) sources[board] = src;
      else delete sources[board];
      return { ...p, sources };
    });
  },
  installFirmware(board, fw) {
    get().mutate((p) => ({ ...p, firmware: { ...(p.firmware ?? {}), [board]: fw } }), false);
  },
  select(sel) {
    set({ selection: sel });
    if (sel?.kind === "part") {
      const part = get().project.parts.find((p) => p.id === sel.id);
      if (part && getDef(part.type)?.board) set({ activeBoard: sel.id });
    }
  },
  setView(v) {
    set({ view: { ...get().view, ...v } });
  },
  setWiring(w) {
    set({ wiring: w });
  },
  setBottom(tab, open = true) {
    set({ bottomTab: tab, bottomOpen: open });
  },
  setBottomOpen(open) {
    set({ bottomOpen: open });
    saveUi();
  },
  setBottomH(h) {
    set({ bottomH: Math.max(120, Math.min(700, h)) });
    saveUi();
  },
  setActiveBoard(id) {
    set({ activeBoard: id });
  },
}));

const UI_KEY = "learniot-ui-v1";
function saveUi() {
  try {
    const s = useEditor.getState();
    localStorage.setItem(UI_KEY, JSON.stringify({ inspectorOpen: s.inspectorOpen, bottomOpen: s.bottomOpen, bottomH: s.bottomH }));
  } catch {
    /* ignore */
  }
}

/** restore panel layout from the last session */
export function loadUi() {
  try {
    const raw = localStorage.getItem(UI_KEY);
    if (!raw) return;
    const u = JSON.parse(raw) as { inspectorOpen?: boolean; bottomOpen?: boolean; bottomH?: number };
    useEditor.setState({
      inspectorOpen: u.inspectorOpen ?? true,
      bottomOpen: u.bottomOpen ?? true,
      bottomH: typeof u.bottomH === "number" ? Math.max(120, Math.min(700, u.bottomH)) : 300,
    });
  } catch {
    /* ignore */
  }
}

export function loadSavedProject(): Project | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Project;
    if (p?.version !== 1 || !Array.isArray(p.parts)) return null;
    p.parts = p.parts.filter((x) => getDef(x.type));
    return p;
  } catch {
    return null;
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
export function startAutosave() {
  return useEditor.subscribe((s, prev) => {
    if (s.project === prev.project) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(s.project));
      } catch {
        /* quota */
      }
    }, 400);
  });
}

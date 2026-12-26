"use client";
import { NOOP_HOOKS, Simulator, type BoardStatus, type SimHooks } from "./sim/simulator";
import { compileSketch } from "./sim/board";
import { compileErrorLines, estimateSize, sizeLines, uploadSteps } from "./firmware";
import type { OutputLine, UploadState } from "./simStore";
import type { PartDef } from "./types";
import { useEditor } from "./store";
import { appendSerial, useSim } from "./simStore";
import { audio } from "./audio";
import { garble } from "./sim/format";
import type { LogEntry, Problem } from "./types";
import { getDef } from "@/parts/registry";

function monitorBaudOf(board: string) {
  const mb = useSim.getState().monitorBaud[board];
  if (mb) return mb;
  const part = useEditor.getState().project.parts.find((p) => p.id === board);
  return (part && getDef(part.type)?.board?.monitorBaud) || 115200;
}

let sim: Simulator | null = null;

// A dev hot-reload of this module must not leave the previous simulator running in the background.
const G = globalThis as unknown as { __learniotSim?: Simulator | null };
if (G.__learniotSim) {
  try {
    G.__learniotSim.stop();
  } catch {
    /* ignore */
  }
  G.__learniotSim = null;
}
let unsub: (() => void) | null = null;
let logSeq = 0;

const pending = {
  vis: {} as Record<string, Record<string, unknown>>,
  logs: [] as LogEntry[],
  serial: [] as [string, "out" | "sys" | "err" | "in", string][],
  problems: [] as [string, Problem | null][],
  status: {} as Record<string, BoardStatus>,
};
let raf = 0;

function flush() {
  raf = 0;
  const s = useSim.getState();
  const patch: Partial<ReturnType<typeof useSim.getState>> = {};
  if (Object.keys(pending.vis).length) {
    const visual = { ...s.visual };
    for (const [id, p] of Object.entries(pending.vis)) visual[id] = { ...visual[id], ...p };
    patch.visual = visual;
    pending.vis = {};
  }
  if (pending.logs.length) {
    if (!s.logsPaused) patch.logs = [...s.logs, ...pending.logs].slice(-3000);
    pending.logs = [];
  }
  if (pending.serial.length) {
    let serial = s.serial;
    for (const [b, k, t] of pending.serial) serial = appendSerial(b, k, t, serial);
    patch.serial = serial;
    pending.serial = [];
  }
  if (pending.problems.length) {
    const problems = { ...s.problems };
    for (const [k, p] of pending.problems) {
      if (p) problems[k] = p;
      else delete problems[k];
    }
    patch.problems = problems;
    pending.problems = [];
  }
  if (Object.keys(pending.status).length) {
    patch.boardStatus = { ...s.boardStatus, ...pending.status };
    pending.status = {};
  }
  useSim.setState(patch);
}

function schedule() {
  if (!raf) raf = typeof requestAnimationFrame !== "undefined" ? requestAnimationFrame(flush) : (setTimeout(flush, 16) as unknown as number);
}

const hooks: SimHooks = {
  visual(id, patch) {
    pending.vis[id] = { ...pending.vis[id], ...patch };
    schedule();
  },
  log(e) {
    pending.logs.push({ ...e, id: ++logSeq });
    schedule();
  },
  problem(part, code, msg, level) {
    pending.problems.push([`${part}:${code}`, msg ? { id: `${part}:${code}`, part, level, msg } : null]);
    schedule();
  },
  serial(board, text, kind, baud) {
    const mb = monitorBaudOf(board);
    const shown = kind === "out" && baud && baud !== mb ? garble(text, mb / baud) : text;
    pending.serial.push([board, kind, shown]);
    schedule();
  },
  voice(key, v) {
    audio.voice(key, v);
  },
  click(kind, gain) {
    audio.click(kind, gain);
  },
  boardStatus(id, st) {
    pending.status[id] = st;
    schedule();
  },
  setProp(id, key, value) {
    useEditor.getState().setProp(id, key, value, false);
  },
};

export function getSim() {
  return sim;
}

export function isRunning() {
  return !!sim?.running;
}

export function startSim() {
  if (sim) stopSim(false);
  audio.ensure();
  const project = useEditor.getState().project;
  useSim.setState({ running: true, startedAt: performance.now(), visual: {}, problems: {}, logs: [], boardStatus: {}, codeDirty: {} });
  // keep serial history across runs but mark the reset
  const serial = { ...useSim.getState().serial };
  for (const p of project.parts) if (serial[p.id]?.length) serial[p.id] = [...serial[p.id], { kind: "sys", text: "\n──────── reset ────────\n" }];
  useSim.setState({ serial });
  sim = new Simulator(project, hooks);
  G.__learniotSim = sim;
  sim.start();
  unsub = useEditor.subscribe((s, prev) => {
    if (!sim || s.project === prev.project) return;
    sim.sync(s.project);
  });
}

export function stopSim(analyze = true) {
  unsub?.();
  unsub = null;
  sim?.stop();
  sim = null;
  G.__learniotSim = null;
  audio.stopAll();
  useSim.setState({ running: false, visual: {}, problems: {}, boardStatus: {}, codeDirty: {} });
  if (analyze) runAnalysis();
}

export function restartSim() {
  stopSim(false);
  startSim();
}

export function sendSerial(board: string, text: string) {
  const b = sim?.board(board);
  if (!b) return;
  useSim.setState({ serial: appendSerial(board, "in", text, useSim.getState().serial) });
  const mb = monitorBaudOf(board);
  b.serialInput(b.serial.baud && b.serial.baud !== mb ? garble(text, b.serial.baud / mb) : text);
}

export function clearSerial(board: string) {
  useSim.setState({ serial: { ...useSim.getState().serial, [board]: [] } });
}

// ------------------------------------------------------- design analysis
let anTimer: ReturnType<typeof setTimeout> | null = null;
export function runAnalysis() {
  if (anTimer) clearTimeout(anTimer);
  anTimer = setTimeout(() => {
    if (sim) return;
    const design: Record<string, Problem> = {};
    const h: SimHooks = {
      visual() {},
      log() {},
      problem(part, code, msg, level) {
        const k = `${part}:${code}`;
        if (msg) design[k] = { id: k, part, level, msg };
        else delete design[k];
      },
      serial() {},
      voice() {},
      click() {},
      boardStatus() {},
      setProp() {},
    };
    try {
      const a = new Simulator(useEditor.getState().project, h, { analysis: true });
      a.analyze();
      a.stop();
    } catch (e) {
      console.error("analysis failed", e);
    }
    useSim.setState({ design });
  }, 250);
}

let anUnsub: (() => void) | null = null;
export function startDesignAnalysis() {
  anUnsub?.();
  anUnsub = useEditor.subscribe((s, prev) => {
    if (s.project !== prev.project && !sim) runAnalysis();
  });
  runAnalysis();
  return () => anUnsub?.();
}

// debugging / automated-test handle (development builds only)
if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") (window as unknown as { __learniot: unknown }).__learniot = { getSim, useEditor, useSim, startSim, stopSim };

// ------------------------------------------------------- verify / upload
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function out(board: string, line: OutputLine | OutputLine[], replace = false) {
  const lines = Array.isArray(line) ? line : [line];
  const cur = useSim.getState().output[board] ?? [];
  const next = replace && cur.length ? [...cur.slice(0, -1), ...lines] : [...cur, ...lines];
  useSim.setState({ output: { ...useSim.getState().output, [board]: next.slice(-400) } });
}

function setUpload(u: UploadState | null) {
  useSim.setState({ upload: u });
}

function boardDef(board: string): PartDef | undefined {
  const part = useEditor.getState().project.parts.find((p) => p.id === board);
  const def = part && getDef(part.type);
  return def?.board ? def : undefined;
}

/** Things on the board's pins that break uploading on real hardware */
function preflight(board: string, def: PartDef): string | null {
  let s = sim;
  let temp: Simulator | null = null;
  if (!s) {
    temp = new Simulator(useEditor.getState().project, NOOP_HOOKS, { analysis: true });
    temp.analyze();
    s = temp;
  }
  const sig = (pin: string) => s!.sigOf(board, pin);
  let f: string | null = null;
  const fam = def.board!.family;
  if (fam === "avr" && sig("D0").strength >= 2) f = "rx";
  if (def.type === "esp32-devkit-v1") {
    const g = sig("D12");
    if (g.strength >= 1 && g.v > 2) f = "strap12";
  }
  if (fam === "esp8266") {
    const g = sig("D8");
    if (g.strength >= 1 && g.v > 2) f = "strap15";
  }
  temp?.stop();
  return f;
}

const HINTS: Record<string, string> = {
  rx: "💡 Something is driving pin 0 (RX). The USB-serial chip talks to the bootloader over RX/TX, so disconnect whatever is on D0/D1 while uploading (or move it to other pins / SoftwareSerial).",
  strap12: "💡 GPIO12 (MTDI) is pulled HIGH. At reset this strapping pin tells the ESP32 its flash runs at 1.8 V, so writing fails. Disconnect it while uploading or use another pin.",
  strap15: "💡 D8 (GPIO15) is pulled HIGH. It must be LOW at reset or the ESP8266 won't enter its bootloader. Use another pin or add a pull-down.",
};

async function compileStep(board: string, def: PartDef, code: string, verifyOnly: boolean) {
  setUpload({ board, phase: "compiling", progress: 0, verifyOnly });
  useSim.setState({ output: { ...useSim.getState().output, [board]: [] } });
  out(board, { text: `Compiling sketch for ${def.name}${def.board!.family === "esp32" ? " (esp32:esp32:esp32doit-devkit-v1)" : def.board!.family === "avr" ? ` (arduino:avr:${def.type === "arduino-nano" ? "nano" : "uno"})` : def.board!.family === "rp2040" ? " (rp2040:rp2040:rpipico)" : " (esp8266:esp8266:nodemcuv2)"}…`, kind: "cmd" });
  const t0 = performance.now();
  const res = compileSketch(code, def);
  await sleep(Math.max(0, (def.board!.family === "avr" ? 700 : 1300) - (performance.now() - t0)));
  if (res.errors.length) {
    out(
      board,
      compileErrorLines(res.errors).map((text, i) => ({ text, kind: "err" as const, line: res.errors[i]?.line })),
    );
    setUpload({ board, phase: "failed", progress: 100, verifyOnly });
    return null;
  }
  const size = estimateSize(code, def.board!, def);
  out(board, sizeLines(size, def.board!.family).map((text) => ({ text, kind: "out" as const })));
  if (size.flash > size.flashMax) {
    out(board, [
      { text: "Sketch too big; see https://support.arduino.cc/hc/en-us/articles/360013825179 for tips on reducing it.", kind: "err" },
      { text: "text section exceeds available space in board", kind: "err" },
      { text: "Compilation error: text section exceeds available space in board", kind: "err" },
    ]);
    setUpload({ board, phase: "failed", progress: 100, verifyOnly });
    return null;
  }
  return size;
}

export async function verifySketch(board: string) {
  if (useSim.getState().upload && ["compiling", "uploading"].includes(useSim.getState().upload!.phase)) return;
  const def = boardDef(board);
  if (!def) return;
  const code = useEditor.getState().project.code[board] ?? def.board!.defaultSketch;
  const size = await compileStep(board, def, code, true);
  if (size) {
    out(board, { text: "✓ Done compiling.", kind: "ok" });
    setUpload({ board, phase: "done", progress: 100, verifyOnly: true });
  }
  setTimeout(() => {
    if (useSim.getState().upload?.board === board && ["done", "failed"].includes(useSim.getState().upload!.phase)) setUpload(null);
  }, 2500);
}

export async function uploadFirmware(board: string) {
  const busy = useSim.getState().upload;
  if (busy && ["compiling", "uploading"].includes(busy.phase)) return;
  const def = boardDef(board);
  if (!def) return;
  const src = useEditor.getState().project.sources?.[board];
  if (src?.kind === "native") return uploadNative(board, def, src.dir, src.env);
  if (useEditor.getState().project.firmware?.[board]?.kind === "native" && sim?.running) {
    // switching this board from a native project back to a sketch: the chip runtime changes
    const size = await compileStep(board, def, useEditor.getState().project.code[board] ?? def.board!.defaultSketch, false);
    if (!size) return;
    const code = useEditor.getState().project.code[board] ?? def.board!.defaultSketch;
    await playUpload(board, def, size, null);
    useEditor.getState().installFirmware(board, { kind: "sketch", code, uploadedAt: Date.now(), bytes: size.flash, ram: size.ram });
    out(board, { text: "✓ Done uploading. The board reset and is now running the new firmware.", kind: "ok" });
    setUpload({ board, phase: "done", progress: 100 });
    restartSim();
    return;
  }
  const code = useEditor.getState().project.code[board] ?? def.board!.defaultSketch;
  const size = await compileStep(board, def, code, false);
  if (!size) return;

  // the bootloader takes over: the running sketch stops, pins float
  const rt = sim?.board(board);
  const wasRunning = !!sim?.running;
  if (rt) {
    rt.holdReset();
    hooks.serial(board, "\n── Upload in progress — the serial port is busy ──\n", "sys", 0);
  }
  const failure = preflight(board, def);
  setUpload({ board, phase: "uploading", progress: 0 });
  for (const st of uploadSteps(def, board, size, failure)) {
    await sleep(st.delay);
    if (!boardDef(board)) return setUpload(null);
    if (st.text !== undefined) out(board, { text: st.text, kind: st.kind ?? "out" }, !!st.replace);
    if (st.progress !== undefined) setUpload({ board, phase: "uploading", progress: st.progress });
  }
  if (failure) {
    out(board, { text: HINTS[failure], kind: "hint" });
    setUpload({ board, phase: "failed", progress: 100 });
    if (rt) {
      hooks.serial(board, "── Upload failed — the board restarts with its previous firmware ──\n", "sys", 0);
      rt.flash(null);
    }
    return;
  }
  useEditor.getState().installFirmware(board, { code, uploadedAt: Date.now(), bytes: size.flash, ram: size.ram });
  setUpload({ board, phase: "done", progress: 100 });
  if (rt && wasRunning && sim) {
    out(board, { text: "✓ Done uploading. The board reset and is now running the new firmware.", kind: "ok" });
    rt.flash(code);
  } else {
    out(board, { text: "✓ Done uploading. The board is powered over USB, so it resets and starts running the new firmware.", kind: "ok" });
    startSim();
  }
  setTimeout(() => {
    if (useSim.getState().upload?.board === board && useSim.getState().upload!.phase === "done") setUpload(null);
  }, 2500);
}

async function playUpload(board: string, def: PartDef, size: { flash: number; ram: number; flashMax: number; ramMax: number }, failure: string | null) {
  setUpload({ board, phase: "uploading", progress: 0 });
  for (const st of uploadSteps(def, board, size, failure)) {
    await sleep(st.delay);
    if (st.text !== undefined) out(board, { text: st.text, kind: st.kind ?? "out" }, !!st.replace);
    if (st.progress !== undefined) setUpload({ board, phase: "uploading", progress: st.progress });
  }
}

/** Build a PlatformIO project with the host compiler (real compiler output) and "flash" it. */
export async function verifyNative(board: string) {
  const busy = useSim.getState().upload;
  if (busy && ["compiling", "uploading"].includes(busy.phase)) return;
  const def = boardDef(board);
  const src = useEditor.getState().project.sources?.[board];
  if (!def || src?.kind !== "native") return;
  await uploadNative(board, def, src.dir, src.env, true);
}

async function uploadNative(board: string, def: PartDef, dir: string, env?: string, verifyOnly = false) {
  setUpload({ board, phase: "compiling", progress: 2, verifyOnly });
  useSim.setState({ output: { ...useSim.getState().output, [board]: [] } });
  const name = dir.replace(/\/+$/, "").split("/").slice(-2).join("/");
  out(board, { text: `> pio run -e ${env ?? "(default)"}${verifyOnly ? "" : " -t upload"}   ·   ${name}`, kind: "cmd" });
  out(board, { text: "Compiling the real C++ sources with your computer's compiler against the simulated ESP32 hardware layer…", kind: "hint" });
  let result: { ok: boolean; binary?: string; textBytes?: number; dataBytes?: number; name?: string; env?: string } | null = null;
  try {
    const r = await fetch("/api/native/build", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dir, env }) });
    if (!r.ok || !r.body) throw new Error(r.status === 403 ? "native builds are only available while running `npm run dev`" : `HTTP ${r.status}`);
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let compiled = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, "");
        buf = buf.slice(i + 1);
        if (line.startsWith("@@RESULT ")) {
          result = JSON.parse(line.slice(9));
          continue;
        }
        if (/^Compiling /.test(line)) compiled++;
        const kind = /\berror\b|FAILED/.test(line) ? "err" : /\bwarning\b/.test(line) ? "hint" : /SUCCESS/.test(line) ? "ok" : "out";
        out(board, { text: line, kind });
        setUpload({ board, phase: "compiling", progress: Math.min(90, 2 + compiled * 3), verifyOnly });
      }
    }
  } catch (e) {
    out(board, { text: `Build failed: ${String((e as Error).message ?? e)}`, kind: "err" });
  }
  if (!result?.ok || !result.binary) {
    out(board, { text: "Compilation error: see the compiler output above.", kind: "err" });
    setUpload({ board, phase: "failed", progress: 100, verifyOnly });
    return;
  }
  if (verifyOnly) {
    out(board, { text: "✓ Done compiling.", kind: "ok" });
    setUpload({ board, phase: "done", progress: 100, verifyOnly: true });
    setTimeout(() => {
      if (useSim.getState().upload?.board === board && useSim.getState().upload!.phase === "done") setUpload(null);
    }, 2500);
    return;
  }
  const flash = (result.textBytes ?? 0) + (result.dataBytes ?? 0);
  const size = { flash, ram: result.dataBytes ?? 0, flashMax: 1310720, ramMax: 327680 };
  const rt = sim?.board(board);
  const wasRunning = !!sim?.running;
  if (rt) {
    rt.holdReset();
    hooks.serial(board, "\n── Upload in progress — the serial port is busy ──\n", "sys", 0);
  }
  await playUpload(board, def, size, null);
  const fw = { kind: "native" as const, code: "", dir, env: result.env ?? env, binary: result.binary, bytes: flash, ram: size.ram, uploadedAt: Date.now(), name: result.name ?? name };
  useEditor.getState().installFirmware(board, fw);
  setUpload({ board, phase: "done", progress: 100 });
  out(board, { text: "✓ Done uploading. The board resets and boots your firmware.", kind: "ok" });
  if (rt && wasRunning && "setFirmware" in rt) {
    rt.setFirmware(fw);
    rt.flash(null);
  } else if (wasRunning) restartSim();
  else startSim();
  setTimeout(() => {
    if (useSim.getState().upload?.board === board && useSim.getState().upload!.phase === "done") setUpload(null);
  }, 2500);
}

export async function eraseBoardFlash(board: string) {
  await fetch("/api/native/erase", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ session: `lt-${board}` }) }).catch(() => {});
  out(board, [
    { text: "esptool.py v4.5.1 · erase_flash", kind: "cmd" },
    { text: "Erasing flash (this may take a while)...", kind: "out" },
    { text: "Chip erase completed successfully in 9.7s", kind: "ok" },
    { text: "NVS settings, LittleFS files and RTC memory of this board were cleared.", kind: "hint" },
  ]);
}

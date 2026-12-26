"use client";
import { create } from "zustand";
import type { LogEntry, Problem } from "./types";
import type { BoardStatus } from "./sim/simulator";

export interface SerialChunk {
  kind: "out" | "sys" | "err" | "in";
  text: string;
}

export interface OutputLine {
  text: string;
  kind: "out" | "err" | "ok" | "hint" | "cmd";
  line?: number;
}

export interface UploadState {
  board: string;
  phase: "compiling" | "uploading" | "done" | "failed";
  progress: number;
  verifyOnly?: boolean;
}

interface SimState {
  running: boolean;
  startedAt: number;
  visual: Record<string, Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
  serial: Record<string, SerialChunk[]>;
  logs: LogEntry[];
  problems: Record<string, Problem>;
  design: Record<string, Problem>;
  boardStatus: Record<string, BoardStatus>;
  monitorBaud: Record<string, number>;
  muted: boolean;
  volume: number;
  codeDirty: Record<string, boolean>;
  logsPaused: boolean;
  /** compile / upload console per board */
  output: Record<string, OutputLine[]>;
  upload: UploadState | null;
}

export const useSim = create<SimState>(() => ({
  running: false,
  startedAt: 0,
  visual: {},
  serial: {},
  logs: [],
  problems: {},
  design: {},
  boardStatus: {},
  monitorBaud: {},
  muted: false,
  volume: 0.6,
  codeDirty: {},
  logsPaused: false,
  output: {},
  upload: null,
}));

const MAX_SERIAL = 60000;

export function appendSerial(board: string, kind: SerialChunk["kind"], text: string, state: SimState["serial"]) {
  const list = [...(state[board] ?? [])];
  const last = list[list.length - 1];
  if (last && last.kind === kind) list[list.length - 1] = { kind, text: last.text + text };
  else list.push({ kind, text });
  let total = list.reduce((a, c) => a + c.text.length, 0);
  while (total > MAX_SERIAL && list.length) {
    const first = list[0];
    const cut = Math.min(first.text.length, total - MAX_SERIAL);
    if (cut >= first.text.length) {
      list.shift();
      total -= first.text.length;
    } else {
      list[0] = { ...first, text: first.text.slice(cut) };
      total -= cut;
    }
  }
  return { ...state, [board]: list };
}

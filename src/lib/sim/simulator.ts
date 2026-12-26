import { getDef } from "@/parts/registry";
import { pinPos } from "@/lib/geometry";
import type {
  AudioVoice,
  DeviceModel,
  Drive,
  LogDir,
  LogEntry,
  ModelCtx,
  PartDef,
  PartInstance,
  Problem,
  Project,
  Signal,
} from "@/lib/types";
import { BoardRuntime } from "./board";
import { NativeBoardRuntime } from "@/lib/native/runtime";

export const FLOATING: Signal = Object.freeze({ v: NaN, strength: 0, r: Infinity }) as Signal;

export interface SimHooks {
  visual(partId: string, patch: Record<string, unknown>): void;
  log(e: Omit<LogEntry, "id">): void;
  problem(partId: string, code: string, msg: string | null, level: Problem["level"]): void;
  serial(boardId: string, text: string, kind: "out" | "sys" | "err", baud: number): void;
  voice(key: string, v: AudioVoice | null): void;
  click(kind: "relay" | "tick" | "pop" | "snap", gain: number): void;
  boardStatus(boardId: string, status: BoardStatus): void;
  setProp(partId: string, key: string, value: string | number | boolean): void;
}

export interface BoardStatus {
  state: "idle" | "booting" | "running" | "error" | "stopped" | "halted" | "uploading";
  message?: string;
  line?: number;
}

export const NOOP_HOOKS: SimHooks = {
  visual() {},
  log() {},
  problem() {},
  serial() {},
  voice() {},
  click() {},
  boardStatus() {},
  setProp() {},
};

interface PartRT {
  inst: PartInstance;
  def: PartDef;
  model: DeviceModel | null;
  ctx: ModelCtx;
  board?: BoardRuntime | NativeBoardRuntime;
  sigs: Map<string, string>;
  label: string;
}

const sigKey = (s: Signal) =>
  `${Number.isNaN(s.v) ? "f" : s.v.toFixed(2)}|${s.strength}|${s.duty?.toFixed(3) ?? ""}|${s.freq ?? ""}|${s.servoUs ?? ""}|${s.conflict ? 1 : 0}`;

export class Simulator {
  rts = new Map<string, PartRT>();
  project: Project;
  hooks: SimHooks;
  t0 = performance.now();
  running = false;
  analysis: boolean;

  private pinKeys: string[] = [];
  private pinIndex = new Map<string, number>();
  private basePar = new Int32Array(0);
  private netOf = new Int32Array(0);
  private netSigs: Signal[] = [];
  private netMembers: number[][] = [];
  private dirty = true;
  private resolving = false;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private lastTick = 0;
  private problemsSeen = new Set<string>();

  constructor(project: Project, hooks: SimHooks, opts: { analysis?: boolean } = {}) {
    this.project = project;
    this.hooks = hooks;
    this.analysis = !!opts.analysis;
    for (const p of project.parts) this.addPart(p);
    this.buildTopology();
  }

  now() {
    return performance.now() - this.t0;
  }

  // ---------------------------------------------------------------- parts
  private label(inst: PartInstance, def: PartDef) {
    const same = this.project.parts.filter((p) => p.type === inst.type);
    const idx = same.findIndex((p) => p.id === inst.id);
    return same.length > 1 ? `${def.name} #${idx + 1}` : def.name;
  }

  private addPart(inst: PartInstance) {
    const def = getDef(inst.type);
    if (!def) return;
    const id = inst.id;
    const rt: PartRT = { inst, def, model: null, ctx: null as unknown as ModelCtx, sigs: new Map(), label: "" };
    rt.label = this.label(inst, def);
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const sim = this;
    const ctx: ModelCtx = {
      id,
      get part() {
        return rt.inst;
      },
      def,
      now: () => sim.now(),
      sig: (pin) => sim.sigOf(id, pin),
      v: (pin) => sim.sigOf(id, pin).v,
      supply: (vcc = "VCC", gnd = "GND") => {
        const a = sim.sigOf(id, vcc);
        const b = sim.sigOf(id, gnd);
        if (a.strength < 2 || b.strength < 2 || a.conflict || b.conflict) return 0;
        const d = a.v - b.v;
        return Number.isFinite(d) ? d : 0;
      },
      prop: <T,>(k: string) => {
        const v = rt.inst.props[k];
        if (v !== undefined) return v as T;
        return def.props?.find((p) => p.key === k)?.default as T;
      },
      setProp: (k, v) => {
        rt.inst = { ...rt.inst, props: { ...rt.inst.props, [k]: v } };
        sim.hooks.setProp(id, k, v);
      },
      vis: (patch) => sim.hooks.visual(id, patch),
      log: (msg, dir: LogDir = "info") => {
        if (sim.analysis) return;
        sim.hooks.log({ t: sim.now(), part: id, name: rt.label, dir, msg });
      },
      problem: (code, msg, level = "warn") => sim.setProblem(id, code, msg, level),
      invalidate: () => sim.invalidate(),
      resolve: () => {
        sim.invalidate();
        sim.resolve();
      },
      sound: (voice, key) => {
        if (sim.analysis || !sim.running) return;
        sim.hooks.voice(`${id}:${key ?? ""}`, voice);
      },
      click: (kind, gain = 1) => {
        if (sim.analysis || !sim.running) return;
        sim.hooks.click(kind, gain);
      },
      uartSend: (pin, text, baud) => sim.uartSend(id, pin, text, baud),
      peers: (pin) => sim.peers(id, pin),
      rand: () => Math.random(),
      running: () => sim.running,
      analysis: () => sim.analysis,
    };
    rt.ctx = ctx;
    if (def.board) {
      const fw = this.project.firmware?.[id];
      if (fw?.kind === "native") rt.board = new NativeBoardRuntime(this, rt.inst, def, fw, ctx);
      else rt.board = new BoardRuntime(this, rt.inst, def, fw?.code ?? this.project.code[id] ?? def.board.defaultSketch, ctx);
      rt.model = rt.board.model;
    } else if (def.model) {
      try {
        rt.model = def.model(ctx);
      } catch (e) {
        console.error("model init failed", inst.type, e);
      }
    }
    this.rts.set(id, rt);
  }

  private removePart(id: string) {
    const rt = this.rts.get(id);
    if (!rt) return;
    rt.board?.stop();
    rt.model?.dispose?.();
    this.hooks.voice(`${id}:`, null);
    for (const key of [...this.problemsSeen]) {
      if (key.startsWith(id + ":")) {
        this.problemsSeen.delete(key);
        this.hooks.problem(id, key.slice(id.length + 1), null, "warn");
      }
    }
    this.rts.delete(id);
  }

  setProblem(partId: string, code: string, msg: string | null, level: Problem["level"]) {
    const key = `${partId}:${code}`;
    if (msg === null) {
      if (!this.problemsSeen.has(key)) return;
      this.problemsSeen.delete(key);
    } else this.problemsSeen.add(key);
    this.hooks.problem(partId, code, msg, level);
  }

  // ---------------------------------------------------------- topology
  buildTopology() {
    const keys: string[] = [];
    const index = new Map<string, number>();
    const posGroups = new Map<string, number[]>();
    for (const rt of this.rts.values()) {
      for (const pin of rt.def.pins) {
        const k = `${rt.inst.id}/${pin.id}`;
        index.set(k, keys.length);
        keys.push(k);
        const pp = pinPos(rt.inst, rt.def, pin.id);
        if (pp) {
          const pk = `${Math.round(pp.x)},${Math.round(pp.y)}`;
          const g = posGroups.get(pk);
          if (g) g.push(keys.length - 1);
          else posGroups.set(pk, [keys.length - 1]);
        }
      }
    }
    const par = new Int32Array(keys.length);
    for (let i = 0; i < par.length; i++) par[i] = i;
    const find = (a: number): number => {
      while (par[a] !== a) {
        par[a] = par[par[a]];
        a = par[a];
      }
      return a;
    };
    const union = (a: number, b: number) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) par[ra] = rb;
    };
    for (const w of this.project.wires) {
      const a = index.get(`${w.a.part}/${w.a.pin}`);
      const b = index.get(`${w.b.part}/${w.b.pin}`);
      if (a !== undefined && b !== undefined) union(a, b);
    }
    for (const g of posGroups.values()) {
      if (g.length < 2) continue;
      // only connect pins from different parts that overlap (breadboard holes, stacked headers)
      for (let i = 1; i < g.length; i++) {
        const pa = keys[g[0]].split("/")[0];
        const pb = keys[g[i]].split("/")[0];
        if (pa !== pb) union(g[0], g[i]);
      }
    }
    for (const rt of this.rts.values()) {
      for (const grp of rt.def.internal ?? []) {
        const first = index.get(`${rt.inst.id}/${grp[0]}`);
        if (first === undefined) continue;
        for (let i = 1; i < grp.length; i++) {
          const o = index.get(`${rt.inst.id}/${grp[i]}`);
          if (o !== undefined) union(first, o);
        }
      }
    }
    for (let i = 0; i < par.length; i++) par[i] = find(i);
    this.pinKeys = keys;
    this.pinIndex = index;
    this.basePar = par;
    this.dirty = true;
  }

  /** Apply an edited project while running (hot-wiring). */
  sync(project: Project) {
    const prev = this.project;
    this.project = project;
    const nextIds = new Set(project.parts.map((p) => p.id));
    for (const id of [...this.rts.keys()]) if (!nextIds.has(id)) this.removePart(id);
    let topo = prev.wires !== project.wires;
    for (const p of project.parts) {
      const rt = this.rts.get(p.id);
      if (!rt) {
        this.addPart(p);
        topo = true;
        const nrt = this.rts.get(p.id);
        if (this.running && nrt) {
          nrt.model?.start?.();
          nrt.board?.start();
        }
        continue;
      }
      if (rt.inst !== p) {
        const old = rt.inst;
        rt.inst = p;
        if (old.x !== p.x || old.y !== p.y || old.rot !== p.rot) topo = true;
        if (old.props !== p.props) {
          const keys = new Set([...Object.keys(old.props), ...Object.keys(p.props)]);
          for (const k of keys) if (old.props[k] !== p.props[k]) rt.model?.onProp?.(k);
        }
      }
    }
    for (const rt of this.rts.values()) rt.label = this.label(rt.inst, rt.def);
    if (topo) this.buildTopology();
    this.invalidate();
    this.resolve();
  }

  // -------------------------------------------------------- electrical
  invalidate() {
    this.dirty = true;
  }

  sigOf(partId: string, pin: string): Signal {
    this.resolve();
    const i = this.pinIndex.get(`${partId}/${pin}`);
    if (i === undefined) return FLOATING;
    const n = this.netOf[i];
    return this.netSigs[n] ?? FLOATING;
  }

  netId(partId: string, pin: string): number {
    this.resolve();
    const i = this.pinIndex.get(`${partId}/${pin}`);
    if (i === undefined) return -1;
    return this.netOf[i] ?? -1;
  }

  /** all (partId, pinId) in the same net */
  netPins(partId: string, pin: string): { part: string; pin: string }[] {
    const n = this.netId(partId, pin);
    if (n < 0) return [];
    return (this.netMembers[n] ?? []).map((i) => {
      const [part, ...rest] = this.pinKeys[i].split("/");
      return { part, pin: rest.join("/") };
    });
  }

  peers(partId: string, pin: string) {
    const out: { id: string; type: string; pin: string; model: DeviceModel; board: boolean }[] = [];
    for (const p of this.netPins(partId, pin)) {
      if (p.part === partId && p.pin === pin) continue;
      const rt = this.rts.get(p.part);
      if (rt?.model) out.push({ id: p.part, type: rt.inst.type, pin: p.pin, model: rt.model, board: !!rt.def.board });
    }
    return out;
  }

  resolve() {
    if (!this.dirty || this.resolving) return;
    this.resolving = true;
    try {
      let iter = 0;
      do {
        this.dirty = false;
        this.computeNets();
        this.notify();
        iter++;
      } while (this.dirty && iter < 12);
      this.dirty = false;
    } finally {
      this.resolving = false;
    }
  }

  private computeNets() {
    const n = this.pinKeys.length;
    const par = Int32Array.from(this.basePar);
    const find = (a: number): number => {
      while (par[a] !== a) {
        par[a] = par[par[a]];
        a = par[a];
      }
      return a;
    };
    for (const rt of this.rts.values()) {
      const c = rt.model?.closed?.();
      if (!c) continue;
      for (const [pa, pb] of c) {
        const a = this.pinIndex.get(`${rt.inst.id}/${pa}`);
        const b = this.pinIndex.get(`${rt.inst.id}/${pb}`);
        if (a === undefined || b === undefined) continue;
        const ra = find(a);
        const rb = find(b);
        if (ra !== rb) par[ra] = rb;
      }
    }
    const rootNet = new Map<number, number>();
    const netOf = new Int32Array(n);
    const members: number[][] = [];
    for (let i = 0; i < n; i++) {
      const r = find(i);
      let id = rootNet.get(r);
      if (id === undefined) {
        id = members.length;
        rootNet.set(r, id);
        members.push([]);
      }
      netOf[i] = id;
      members[id].push(i);
    }
    const N = members.length;
    const drivers: Drive[][] = Array.from({ length: N }, () => []);
    const links: [number, number, number][] = [];
    for (const rt of this.rts.values()) {
      const m = rt.model;
      if (!m) continue;
      if (m.drive) {
        for (const pin of rt.def.pins) {
          let d: Drive | null = null;
          try {
            d = m.drive(pin.id);
          } catch {
            d = null;
          }
          if (!d || !Number.isFinite(d.v)) continue;
          const i = this.pinIndex.get(`${rt.inst.id}/${pin.id}`);
          if (i !== undefined) drivers[netOf[i]].push(d);
        }
      }
      const rs = m.resistors?.();
      if (rs) {
        for (const [pa, pb, ohms] of rs) {
          const a = this.pinIndex.get(`${rt.inst.id}/${pa}`);
          const b = this.pinIndex.get(`${rt.inst.id}/${pb}`);
          if (a === undefined || b === undefined) continue;
          const na = netOf[a];
          const nb = netOf[b];
          if (na !== nb) links.push([na, nb, Math.max(ohms, 0.01)]);
        }
      }
    }
    const sigs: Signal[] = new Array(N);
    const fixed = new Uint8Array(N);
    for (let k = 0; k < N; k++) {
      const ds = drivers[k];
      if (!ds.length) {
        sigs[k] = FLOATING;
        continue;
      }
      let maxS = 0;
      for (const d of ds) maxS = Math.max(maxS, d.strength);
      const top = ds.filter((d) => d.strength === maxS);
      let conflict = false;
      if (maxS >= 2 && top.length > 1) {
        const vs = top.map((d) => d.v);
        conflict = Math.max(...vs) - Math.min(...vs) > 0.6;
      }
      const lead = top.find((d) => d.freq || d.duty !== undefined || d.servoUs) ?? top[0];
      const v = conflict ? top.reduce((a, d) => a + d.v, 0) / top.length : lead.v;
      sigs[k] = {
        v,
        strength: maxS,
        duty: lead.duty,
        freq: lead.freq,
        servoUs: lead.servoUs,
        r: lead.r ?? 0,
        kind: lead.kind,
        src: lead.src,
        conflict: conflict || undefined,
      };
      if (maxS >= 2) fixed[k] = 1;
    }
    // Resistive network: solve unknown nodes (no strong driver) as weighted averages (nodal analysis).
    if (links.length) {
      const adj: [number, number][][] = Array.from({ length: N }, () => []);
      for (const [a, b, r] of links) {
        adj[a].push([b, r]);
        adj[b].push([a, r]);
      }
      // reachability from fixed / pulled nodes
      const known = new Uint8Array(N);
      const q: number[] = [];
      for (let k = 0; k < N; k++) if (sigs[k].strength > 0) {
        known[k] = 1;
        q.push(k);
      }
      while (q.length) {
        const k = q.pop()!;
        for (const [o] of adj[k]) if (!known[o]) {
          known[o] = 1;
          q.push(o);
        }
      }
      const vEst = new Float64Array(N);
      for (let k = 0; k < N; k++) vEst[k] = Number.isNaN(sigs[k].v) ? 0 : sigs[k].v;
      const unknown: number[] = [];
      for (let k = 0; k < N; k++) if (!fixed[k] && known[k] && adj[k].length) unknown.push(k);
      for (let it = 0; it < 60; it++) {
        let delta = 0;
        for (const k of unknown) {
          let g = 0;
          let gv = 0;
          const s = sigs[k];
          if (s.strength === 1 && Number.isFinite(s.r) && s.r > 0) {
            g += 1 / s.r;
            gv += s.v / s.r;
          }
          for (const [o, r] of adj[k]) {
            if (!known[o]) continue;
            g += 1 / r;
            gv += vEst[o] / r;
          }
          if (g > 0) {
            const nv = gv / g;
            delta = Math.max(delta, Math.abs(nv - vEst[k]));
            vEst[k] = nv;
          }
        }
        if (delta < 1e-4) break;
      }
      for (const k of unknown) {
        // effective series resistance & inherited modulation from the strongest neighbour
        let g = 0;
        let best: Signal | null = null;
        let bestR = Infinity;
        const s0 = sigs[k];
        if (s0.strength === 1 && s0.r > 0) g += 1 / s0.r;
        for (const [o, r] of adj[k]) {
          if (!known[o]) continue;
          const so = sigs[o];
          const rr = r + (Number.isFinite(so.r) ? so.r : 0);
          g += 1 / rr;
          if (fixed[o] && rr < bestR) {
            bestR = rr;
            best = so;
          }
        }
        sigs[k] = {
          v: vEst[k],
          strength: 1,
          r: g > 0 ? 1 / g : Infinity,
          duty: best?.duty,
          freq: best?.freq,
          servoUs: best?.servoUs,
          kind: best ? best.kind : "pull",
          src: best?.src,
        };
      }
    }
    this.netOf = netOf;
    this.netSigs = sigs;
    this.netMembers = members;
  }

  private notify(force = false) {
    for (const rt of this.rts.values()) {
      const m = rt.model;
      if (!m?.onChange) continue;
      let changed = force;
      for (const pin of rt.def.pins) {
        const i = this.pinIndex.get(`${rt.inst.id}/${pin.id}`);
        if (i === undefined) continue;
        const s = this.netSigs[this.netOf[i]] ?? FLOATING;
        const k = sigKey(s);
        if (rt.sigs.get(pin.id) !== k) {
          rt.sigs.set(pin.id, k);
          changed = true;
        }
      }
      if (changed) {
        try {
          m.onChange();
        } catch (e) {
          console.error("onChange failed", rt.inst.type, e);
        }
      }
    }
  }

  /** Run every model's onChange once (used at power-up) */
  refreshAll() {
    this.dirty = true;
    this.resolving = true;
    try {
      this.computeNets();
      this.notify(true);
    } finally {
      this.resolving = false;
    }
    this.resolve();
  }

  // -------------------------------------------------------------- UART
  private uartSend(partId: string, pin: string, text: string, baud: number) {
    for (const p of this.netPins(partId, pin)) {
      const rt = this.rts.get(p.part);
      rt?.board?.uartReceive(p.pin, text, baud);
    }
  }

  // ------------------------------------------------------------ control
  start() {
    if (this.running) return;
    this.running = true;
    this.t0 = performance.now();
    for (const rt of this.rts.values()) rt.model?.start?.();
    this.refreshAll();
    for (const rt of this.rts.values()) rt.board?.start();
    this.lastTick = performance.now();
    this.tickTimer = setInterval(() => this.tick(), 10);
  }

  private tick() {
    const t = performance.now();
    const dt = Math.min(100, t - this.lastTick);
    this.lastTick = t;
    for (const rt of this.rts.values()) {
      if (!rt.model?.tick) continue;
      try {
        rt.model.tick(dt);
      } catch (e) {
        console.error("tick failed", rt.inst.type, e);
      }
    }
    this.resolve();
  }

  /** Design-time evaluation: power the circuit for one instant to collect problems */
  analyze() {
    this.running = false;
    for (const rt of this.rts.values()) rt.model?.start?.();
    this.refreshAll();
  }

  stop() {
    this.running = false;
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = null;
    for (const rt of this.rts.values()) {
      rt.board?.stop();
      try {
        rt.model?.dispose?.();
      } catch {
        /* ignore */
      }
    }
  }

  board(id: string) {
    return this.rts.get(id)?.board;
  }

  rt(id: string) {
    return this.rts.get(id);
  }
}

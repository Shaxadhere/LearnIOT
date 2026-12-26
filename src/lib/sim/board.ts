import type { BoardInfo, DeviceModel, ModelCtx, PartDef, PartInstance, PinDef, Signal } from "@/lib/types";
import type { Simulator } from "./simulator";
import { transpile, type CompileMsg } from "./transpiler";
import { buildApi } from "./api";
import { cprintf, garble, printValue } from "./format";
import { estimateSize } from "@/lib/firmware";
import { A7670E, serverOptions } from "@/lib/native/a7670e";

export class StopSignal extends Error {
  constructor() {
    super("__stopped__");
  }
}

export interface PinState {
  mode: "in" | "out" | "pullup" | "pulldown" | "od";
  level: number;
  duty?: number;
  freq?: number;
  tone?: number;
  servoUs?: number;
  dac?: number;
}

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (...args: string[]) => (...a: unknown[]) => Promise<{
  setup: (() => Promise<void>) | null;
  loop: (() => Promise<void>) | null;
}>;

let LINE_OFFSET: number | null = null;
function lineOffset() {
  if (LINE_OFFSET !== null) return LINE_OFFSET;
  try {
    new Function("a", 'throw new Error("probe")')();
  } catch (e) {
    const m = String((e as Error).stack).match(/(?:<anonymous>|Function):(\d+):\d+/);
    LINE_OFFSET = m ? Number(m[1]) - 1 : 2;
  }
  return LINE_OFFSET ?? 2;
}

export function errorLine(e: unknown): number | undefined {
  const m = String((e as Error)?.stack ?? "").match(/(?:<anonymous>|Function):(\d+):\d+/);
  if (!m) return undefined;
  return Math.max(1, Number(m[1]) - lineOffset());
}

function defines(info: BoardInfo, def: PartDef): string[] {
  const base = ["ARDUINO"];
  switch (info.family) {
    case "esp32":
      return [...base, "ESP32", "ARDUINO_ARCH_ESP32", "ESP_PLATFORM", "ARDUINO_ESP32_DEV"];
    case "esp8266":
      return [...base, "ESP8266", "ARDUINO_ARCH_ESP8266", "ARDUINO_ESP8266_NODEMCU"];
    case "rp2040":
      return [...base, "ARDUINO_ARCH_RP2040", "ARDUINO_RASPBERRY_PI_PICO", "PICO_RP2040"];
    default:
      return [...base, "__AVR__", "ARDUINO_ARCH_AVR", "__AVR_ATmega328P__", def.type === "arduino-nano" ? "ARDUINO_AVR_NANO" : "ARDUINO_AVR_UNO"];
  }
}

export function compileSketch(code: string, def: PartDef): { errors: CompileMsg[]; js?: string } {
  const info = def.board!;
  const { api, classes } = buildApi(null, def, 0);
  const res = transpile(code, { defines: defines(info, def), intBits: info.intBits, classes, apiNames: new Set(Object.keys(api)) });
  if (!res.errors.length) {
    try {
      new AsyncFunction(...Object.keys(api), res.js);
    } catch (e) {
      res.errors.push({ line: 1, col: 0, message: String((e as Error).message) });
    }
  }
  return { errors: res.errors, js: res.js };
}

export class UARTPort {
  baud = 0;
  rx: number[] = [];
  rxMax: number;
  timeout = 1000;
  begun = false;
  overflow = 0;
  constructor(
    public rt: BoardRuntime,
    public name: string,
    public kind: "usb" | "hw" | "soft",
    public rxGpio?: number,
    public txGpio?: number,
  ) {
    this.rxMax = rt.info.family === "avr" ? 64 : 256;
  }
  begin(baud = 9600, _cfg?: number, rx?: number, tx?: number) {
    this.baud = Number(baud) || 9600;
    this.begun = true;
    if (typeof rx === "number" && rx >= 0) this.rxGpio = rx;
    if (typeof tx === "number" && tx >= 0) this.txGpio = tx;
    return true;
  }
  end() {
    this.begun = false;
  }
  feed(text: string) {
    for (let i = 0; i < text.length; i++) {
      if (this.rx.length >= this.rxMax) {
        this.overflow++;
        continue;
      }
      this.rx.push(text.charCodeAt(i) & 0xff);
    }
  }
  private out(s: string) {
    if (!this.begun) {
      this.rt.hint("serial-nobegin-" + this.name, `${this.name}.print() was called before ${this.name}.begin(baud) — nothing is transmitted.`);
      return;
    }
    if (this.kind === "usb") this.rt.serialOut(s, this.baud);
    if (this.txGpio !== undefined && (this.kind !== "usb" || this.rt.info.family !== "rp2040")) this.rt.uartTx(this.txGpio, s, this.baud);
  }
  print = (v?: unknown, arg?: number) => {
    const s = printValue(v, arg);
    this.out(s);
    return s.length;
  };
  println = (v?: unknown, arg?: number) => {
    const s = (v === undefined ? "" : printValue(v, arg)) + "\r\n";
    this.out(s);
    return s.length;
  };
  printf = (fmt: string, ...args: unknown[]) => {
    const s = cprintf(fmt, args);
    this.out(s);
    return s.length;
  };
  write = (v: unknown, len?: number) => {
    let s = "";
    if (typeof v === "number") s = String.fromCharCode(v & 0xff);
    else if (Array.isArray(v)) s = v.slice(0, len ?? v.length).map((b) => (typeof b === "number" ? String.fromCharCode(b & 0xff) : String(b))).join("");
    else s = String(v ?? "");
    this.out(s);
    return s.length;
  };
  available = () => this.rx.length;
  availableForWrite = () => 63;
  read = () => (this.rx.length ? this.rx.shift()! : -1);
  peek = () => (this.rx.length ? this.rx[0] : -1);
  flush = () => {};
  setTimeout = (ms: number) => {
    this.timeout = Number(ms) || 0;
  };
  setRxBufferSize = (n: number) => {
    this.rxMax = n;
  };
  baudRate = () => this.baud;
  private async waitChar(deadline: number): Promise<number> {
    while (!this.rx.length) {
      if (this.rt.millisRaw() >= deadline) return -1;
      await this.rt.sleep(5);
    }
    return this.rx.shift()!;
  }
  readStringUntil = async (term: string | number) => {
    const t = typeof term === "number" ? term : String(term).charCodeAt(0);
    let out = "";
    let deadline = this.rt.millisRaw() + this.timeout;
    for (;;) {
      const c = await this.waitChar(deadline);
      if (c < 0 || c === t) return out;
      out += String.fromCharCode(c);
      deadline = this.rt.millisRaw() + this.timeout;
    }
  };
  readString = async () => {
    let out = "";
    let deadline = this.rt.millisRaw() + this.timeout;
    for (;;) {
      const c = await this.waitChar(deadline);
      if (c < 0) return out;
      out += String.fromCharCode(c);
      deadline = this.rt.millisRaw() + this.timeout;
    }
  };
  readBytesUntil = async (term: string | number, _buf: unknown, len: number) => (await this.readStringUntil(term)).slice(0, len).length;
  parseInt = async () => {
    const deadline = this.rt.millisRaw() + this.timeout;
    let s = "";
    for (;;) {
      while (!this.rx.length) {
        if (this.rt.millisRaw() >= deadline) return Number(s) || 0;
        await this.rt.sleep(5);
      }
      const ch = String.fromCharCode(this.rx[0]);
      if (/[0-9]/.test(ch) || (ch === "-" && !s)) {
        s += ch;
        this.rx.shift();
      } else if (s) return Number(s) || 0;
      else this.rx.shift();
    }
  };
  parseFloat = async () => {
    const deadline = this.rt.millisRaw() + this.timeout;
    let s = "";
    for (;;) {
      while (!this.rx.length) {
        if (this.rt.millisRaw() >= deadline) return Number(s) || 0;
        await this.rt.sleep(5);
      }
      const ch = String.fromCharCode(this.rx[0]);
      if (/[0-9.]/.test(ch) || (ch === "-" && !s)) {
        s += ch;
        this.rx.shift();
      } else if (s) return Number(s) || 0;
      else this.rx.shift();
    }
  };
  find = (target: string) => {
    const text = String.fromCharCode(...this.rx);
    const i = text.indexOf(target);
    if (i < 0) {
      this.rx = [];
      return false;
    }
    this.rx.splice(0, i + target.length);
    return true;
  };
  toString() {
    return "1";
  }
}

export class BoardRuntime {
  info: BoardInfo;
  model: DeviceModel;
  pins = new Map<number, PinState>();
  gpioPin = new Map<number, string>();
  pinDef = new Map<string, PinDef>();
  gen = 0;
  alive = false;
  powered = false;
  bootAt = 0;
  ports: UARTPort[] = [];
  serial!: UARTPort;
  interrupts = new Map<number, { fn: () => unknown; mode: number; last: number }>();
  adcBits: number;
  pwmBits: number;
  adcRef: number;
  wifiOn = false;
  wakeReason = "POWERON_RESET";
  uploading = false;
  ramUsed = 0;
  modem: A7670E | null = null;
  private modemPins = new Map<number, number>();
  private floatNoise = new Map<number, { lvl: number; until: number }>();
  private hyst = new Map<number, number>();
  private hinted = new Set<string>();
  private lastYield = 0;
  private yc = 0;
  private lastTx = -1e9;
  private lastRx = -1e9;
  private visKey = "";
  private timers = new Set<ReturnType<typeof setTimeout>>();
  api: Record<string, unknown> = {};

  constructor(
    public sim: Simulator,
    public inst: PartInstance,
    public def: PartDef,
    public code: string,
    public ctx: ModelCtx,
  ) {
    this.info = def.board!;
    for (const p of def.pins) {
      this.pinDef.set(p.id, p);
      if (p.gpio !== undefined && !this.gpioPin.has(p.gpio)) this.gpioPin.set(p.gpio, p.id);
    }
    this.adcBits = this.info.adcReadBits;
    this.pwmBits = this.info.pwmBits;
    this.adcRef = this.info.adcRef;
    this.model = {
      drive: (pinId: string) => this.drive(pinId),
      onChange: () => this.onNets(),
      tick: (dt: number) => {
        this.modemTick(dt);
        this.tickVis();
      },
      dispose: () => this.stop(),
    };
    const m = this.info.modem;
    if (m) {
      this.modem = new A7670E(
        {
          now: () => this.sim.now(),
          send: (text) => {
            for (const port of this.ports) if (port.begun && port.rxGpio === m.uart.rx) port.feed(port.baud === 115200 ? text : garble(text, port.baud / 115200));
            this.lastRx = this.sim.now();
          },
          log: (msg, dir) => this.ctx.log(`[A7670E] ${msg}`, dir),
        },
        this.modemOpts(),
      );
    }
  }

  private modemOpts() {
    return {
      simInserted: !!this.ctx.prop("sim"),
      simPin: false,
      operator: String(this.ctx.prop("operator") ?? "Jazz"),
      rat: "LTE" as const,
      rssiDbm: Number(this.ctx.prop("rssi") ?? -71),
      battery: !!this.ctx.prop("battery"),
      ...serverOptions((k) => this.ctx.prop(k)),
    };
  }

  private modemTick(dt: number) {
    if (!this.modem) return;
    this.modem.setOptions(this.modemOpts());
    this.modem.tick(dt);
  }

  /** mirror the ESP32's writes to the modem control lines (internal to the board) */
  private syncModemPins() {
    const m = this.info.modem;
    if (!m || !this.modem) return;
    for (const g of [m.power, m.pwrkey, m.reset, m.dtr]) {
      const st = this.pins.get(g);
      const lvl = this.alive && st?.mode === "out" ? st.level : 0;
      if (this.modemPins.get(g) === lvl) continue;
      this.modemPins.set(g, lvl);
      if (g === m.power) this.modem.setPowerRail(!!lvl);
      else if (g === m.pwrkey) this.modem.setPwrKey(lvl ? 1 : 0);
      else if (g === m.reset) this.modem.setReset(lvl ? 1 : 0);
      else this.modem.setDtr(lvl ? 1 : 0);
    }
  }

  // ------------------------------------------------------------- helpers
  millisRaw() {
    return this.sim.now() - this.bootAt;
  }
  live(gen: number) {
    return this.alive && this.gen === gen;
  }
  check(gen: number) {
    if (!this.live(gen)) throw new StopSignal();
  }
  sleep(ms: number) {
    return new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        this.timers.delete(t);
        resolve();
      }, Math.max(0, ms));
      this.timers.add(t);
    });
  }
  /** cooperative yield used inside loops */
  y(gen: number): Promise<void> | void {
    if (this.gen !== gen || !this.alive) throw new StopSignal();
    if ((++this.yc & 15) === 0) {
      const t = performance.now();
      if (t - this.lastYield > 10) {
        this.lastYield = t;
        return new Promise<void>((r) => setTimeout(r, 0)).then(() => this.check(gen));
      }
    }
  }
  markYield() {
    this.lastYield = performance.now();
  }
  hint(key: string, msg: string, level: "warn" | "info" | "error" = "warn") {
    if (this.hinted.has(key)) return;
    this.hinted.add(key);
    this.ctx.problem(key, msg, level);
  }
  pinName(gpio: number) {
    const id = this.gpioPin.get(gpio);
    const p = id ? this.pinDef.get(id) : undefined;
    if (this.info.family === "esp32" || this.info.family === "rp2040") return `GPIO${gpio}`;
    return p ? p.label : `pin ${gpio}`;
  }
  pinHasCap(gpio: number, cap: string) {
    const id = this.gpioPin.get(gpio);
    const p = id ? this.pinDef.get(id) : undefined;
    return !!p?.caps?.includes(cap as never);
  }
  exists(gpio: number) {
    return this.gpioPin.has(gpio) || gpio === this.info.ledBuiltin || !!this.info.internalGpios?.includes(gpio);
  }

  serialOut(text: string, baud: number, kind: "out" | "sys" | "err" = "out") {
    this.sim.hooks.serial(this.inst.id, text, kind, baud);
    if (kind === "out") this.lastTx = this.sim.now();
  }
  sys(text: string) {
    this.sim.hooks.serial(this.inst.id, text, "sys", 0);
  }
  uartTx(gpio: number, text: string, baud: number) {
    const m = this.info.modem;
    if (m && this.modem && gpio === m.uart.tx) {
      this.modem.receive(baud === 115200 ? text : garble(text, 115200 / baud));
      this.lastTx = this.sim.now();
      return;
    }
    const pin = this.gpioPin.get(gpio);
    if (pin) this.ctx.uartSend(pin, text, baud);
  }
  uartReceive(pinId: string, text: string, baud: number) {
    const gpio = this.pinDef.get(pinId)?.gpio;
    if (gpio === undefined || !this.alive) return;
    for (const port of this.ports) {
      if (!port.begun || port.rxGpio !== gpio) continue;
      port.feed(port.baud === baud ? text : garble(text, port.baud / baud));
      this.lastRx = this.sim.now();
    }
  }
  serialInput(text: string) {
    if (!this.alive) return;
    this.serial.feed(text);
    this.lastRx = this.sim.now();
  }

  // ------------------------------------------------------------- pins
  state(gpio: number): PinState {
    let st = this.pins.get(gpio);
    if (!st) {
      st = { mode: "in", level: 0 };
      this.pins.set(gpio, st);
    }
    return st;
  }
  changed() {
    this.sim.invalidate();
    this.sim.resolve();
    this.syncModemPins();
  }
  sigOfGpio(gpio: number): Signal | null {
    const pin = this.gpioPin.get(gpio);
    if (!pin) return null;
    return this.sim.sigOf(this.inst.id, pin);
  }

  readLevel(gpio: number, report = true): number {
    const s = this.sigOfGpio(gpio);
    if (!s) {
      if (this.modem && gpio === this.info.modem?.ring) return this.modem.ring();
      if (this.modem && gpio === this.info.modem?.uart.rx) return 1;
      const st = this.pins.get(gpio);
      return st?.mode === "out" ? st.level : 0;
    }
    if (s.strength === 0 || Number.isNaN(s.v)) {
      if (report)
        this.ctx.problem(
          `float-${gpio}`,
          `${this.pinName(gpio)} is floating (not driven by anything). digitalRead() returns random noise — use INPUT_PULLUP or add a pull-down resistor.`,
          "warn",
        );
      const now = this.sim.now();
      let f = this.floatNoise.get(gpio);
      if (!f || now > f.until) {
        f = { lvl: Math.random() < 0.5 ? 1 : 0, until: now + 15 + Math.random() * 250 };
        this.floatNoise.set(gpio, f);
      }
      return f.lvl;
    }
    if (report) this.ctx.problem(`float-${gpio}`, null);
    if (s.conflict) return Math.random() < 0.5 ? 1 : 0;
    if (s.duty !== undefined && s.freq && s.duty > 0 && s.duty < 1) return Math.random() < s.duty ? 1 : 0;
    const V = this.info.logicV;
    const fam = this.info.family;
    const vih = fam === "avr" ? 0.6 * V : fam === "rp2040" ? 2.0 : 0.75 * V;
    const vil = fam === "avr" ? 0.3 * V : fam === "rp2040" ? 0.8 : 0.25 * V;
    const prev = this.hyst.get(gpio) ?? 0;
    const lvl = s.v >= vih ? 1 : s.v <= vil ? 0 : prev;
    this.hyst.set(gpio, lvl);
    return lvl;
  }

  /** set several pins and resolve once (used by bit-banging libraries) */
  writePins(list: [number, number][]) {
    for (const [g, l] of list) {
      const st = this.state(g);
      st.mode = "out";
      st.level = l ? 1 : 0;
      delete st.duty;
      delete st.tone;
      delete st.servoUs;
    }
    this.changed();
  }

  private drive(pinId: string) {
    if (!(this.powered || this.sim.analysis)) return null;
    const pd = this.pinDef.get(pinId);
    if (!pd) return null;
    if (pd.kind === "gnd") return { v: 0, strength: 3, r: 0, kind: "supply" as const, src: "GND" };
    if (pd.kind === "power") {
      if (pd.supply === undefined) return null;
      // VIN / VSYS sit behind a diode: an external supply on them simply wins
      const weak = pd.id === "VIN" || pd.id === "VSYS";
      return { v: pd.supply, strength: weak ? 2 : 3, r: weak ? 1 : 0.2, kind: "supply" as const, src: pd.label };
    }
    if (pd.gpio === undefined || !this.alive) return null;
    if (this.gpioPin.get(pd.gpio) !== pinId && !(this.def.internal ?? []).some((g) => g.includes(pinId))) return null;
    const st = this.pins.get(pd.gpio);
    if (!st) return null;
    const V = this.info.logicV;
    const r = this.info.gpioOhms;
    const src = this.pinName(pd.gpio);
    if (st.dac !== undefined) return { v: st.dac, strength: 2, r: 200, kind: "gpio" as const, src };
    switch (st.mode) {
      case "out":
        if (st.tone) return { v: V, strength: 2, r, kind: "gpio" as const, freq: st.tone, duty: 0.5, src };
        if (st.servoUs) return { v: V, strength: 2, r, kind: "gpio" as const, servoUs: st.servoUs, duty: st.servoUs / 20000, freq: 50, src };
        if (st.duty !== undefined) return { v: st.duty > 0 ? V : 0, strength: 2, r, kind: "gpio" as const, duty: st.duty, freq: st.freq, src };
        return { v: st.level ? V : 0, strength: 2, r, kind: "gpio" as const, src };
      case "od":
        return st.level ? null : { v: 0, strength: 2, r, kind: "gpio" as const, src };
      case "pullup":
        return { v: V, strength: 1, r: this.info.internalPullupOhms, kind: "pull" as const, src };
      case "pulldown":
        return { v: 0, strength: 1, r: this.info.internalPullupOhms, kind: "pull" as const, src };
    }
    return null;
  }

  private onNets() {
    // interrupts
    for (const [gpio, isr] of this.interrupts) {
      const lvl = this.readLevel(gpio, false);
      if (lvl === isr.last) continue;
      isr.last = lvl;
      const m = isr.mode;
      const fire = m === 1 || (m === 3 && lvl === 1) || (m === 2 && lvl === 0) || (m === 4 && lvl === 0) || (m === 5 && lvl === 1);
      if (fire && this.alive) this.callIsr(isr.fn);
    }
    // electrical rule checks
    const V = this.info.logicV;
    for (const p of this.def.pins) {
      const s = this.sim.sigOf(this.inst.id, p.id);
      if (p.kind === "power" || p.kind === "gnd") {
        this.ctx.problem(
          `short-${p.id}`,
          s.conflict ? `Short circuit on ${p.label}: it is connected to a different supply voltage. A real board would brown out or burn the regulator.` : null,
          "error",
        );
        continue;
      }
      if (p.gpio === undefined) continue;
      const st = this.pins.get(p.gpio);
      if (s.conflict) {
        this.ctx.problem(`short-${p.id}`, `Short circuit on ${this.pinName(p.gpio)}: the pin drives one level while something else forces another. This can destroy the pin.`, "error");
      } else this.ctx.problem(`short-${p.id}`, null);
      const tolerant = this.info.family === "avr";
      if (!tolerant && s.strength >= 1 && s.v > V + 0.4 && st?.mode !== "out") {
        this.ctx.problem(
          `ov-${p.id}`,
          `${s.v.toFixed(1)} V on ${this.pinName(p.gpio)} — the ${this.info.mcu} pins are 3.3 V only (not 5 V tolerant). Use a voltage divider or level shifter.`,
          "error",
        );
      } else this.ctx.problem(`ov-${p.id}`, null);
    }
  }

  private callIsr(fn: () => unknown) {
    try {
      const r = fn() as Promise<unknown> | undefined;
      if (r && typeof r.catch === "function") r.catch((e) => this.fail(e));
    } catch (e) {
      this.fail(e);
    }
  }

  private tickVis() {
    const st = this.pins.get(this.info.ledBuiltin);
    let led = 0;
    if (this.alive && st && st.mode === "out") {
      led = st.tone ? 0.5 : st.duty !== undefined ? st.duty : st.level;
      if (this.info.ledActiveLow) led = 1 - led;
    }
    const now = this.sim.now();
    const tx = this.uploading ? Math.random() < 0.6 : now - this.lastTx < 60;
    const rx = this.uploading ? Math.random() < 0.6 : now - this.lastRx < 60;
    const on = this.powered;
    const key = `${on}|${led.toFixed(2)}|${tx}|${rx}`;
    if (key !== this.visKey) {
      this.visKey = key;
      this.ctx.vis({ on, led, tx, rx });
    }
  }

  // --------------------------------------------------------- lifecycle
  status(state: "idle" | "booting" | "running" | "error" | "stopped" | "halted" | "uploading", message?: string, line?: number) {
    this.sim.hooks.boardStatus(this.inst.id, { state, message, line });
  }

  fail(e: unknown) {
    if (e instanceof StopSignal || (e as Error)?.message === "__stopped__") return;
    const line = errorLine(e);
    let msg = String((e as Error)?.message ?? e);
    msg = msg
      .replace(/^(\w+) is not a function$/, "'$1' is not a function (or not available on this board)")
      .replace(/Cannot read properties of (undefined|null) \(reading '(\w+)'\)/, "tried to use '.$2' on a value that is $1")
      .replace(/Maximum call stack size exceeded/, "stack overflow (infinite recursion?)");
    const where = line ? ` (sketch line ${line})` : "";
    if (this.info.family === "esp32") {
      this.serialOut(
        `\r\nGuru Meditation Error: Core  1 panic'ed (${/IntegerDivideByZero/.test(msg) ? "IntegerDivideByZero" : /stack overflow/.test(msg) ? "Unhandled debug exception" : "LoadProhibited"}). Exception was unhandled.\r\n` +
          `Backtrace: 0x400d1f2c:0x3ffb1f90 0x400d8a1d:0x3ffb1fb0 0x4008a2e6:0x3ffb1fd0\r\n`,
        115200,
        "err",
      );
    }
    this.sys(`⚠ Runtime error${where}: ${msg}\n   The board has halted. Fix the sketch and press Run again.\n`);
    this.ctx.problem("runtime", `Runtime error${where}: ${msg}`, "error");
    this.status("halted", msg, line);
    this.alive = false;
    this.gen++;
    this.changed();
  }

  resetState() {
    this.pins.clear();
    this.interrupts.clear();
    this.floatNoise.clear();
    this.hyst.clear();
    this.hinted.clear();
    this.adcBits = this.info.adcReadBits;
    this.pwmBits = this.info.pwmBits;
    this.adcRef = this.info.adcRef;
    this.wifiOn = false;
    const fam = this.info.family;
    this.serial = new UARTPort(this, "Serial", "usb", fam === "rp2040" ? undefined : fam === "avr" ? 0 : 3, fam === "rp2040" ? undefined : 1);
    this.ports = [this.serial];
    if (fam === "esp32") {
      this.ports.push(new UARTPort(this, "Serial1", "hw", 9, 10), new UARTPort(this, "Serial2", "hw", 16, 17));
    } else if (fam === "rp2040") {
      this.ports.push(new UARTPort(this, "Serial1", "hw", 1, 0), new UARTPort(this, "Serial2", "hw", 9, 8));
    } else if (fam === "esp8266") {
      this.ports.push(new UARTPort(this, "Serial1", "hw", undefined, 2));
    }
    // clear runtime problems
    for (const key of ["runtime"]) this.ctx.problem(key, null);
  }

  async start() {
    if (this.alive) return;
    this.powered = true;
    this.alive = true;
    const gen = ++this.gen;
    this.resetState();
    this.bootAt = this.sim.now();
    this.ramUsed = estimateSize(this.code, this.info, this.def).ram;
    this.markYield();
    this.status("booting");
    this.changed();
    if (this.info.bootLog) {
      const codes: Record<string, string> = { POWERON_RESET: "0x1", SW_CPU_RESET: "0xc", DEEPSLEEP_RESET: "0x5" };
      this.serialOut(this.info.bootLog.replace("{RST}", `${codes[this.wakeReason] ?? "0x1"} (${this.wakeReason})`).replace("{RSTN}", this.wakeReason === "DEEPSLEEP_RESET" ? "5" : this.wakeReason === "SW_CPU_RESET" ? "4" : "2"), this.info.bootBaud ?? 115200, "out");
    }
    this.wakeReason = "POWERON_RESET";
    // compile
    const { api, classes } = buildApi(this, this.def, gen);
    this.api = api;
    const res = transpile(this.code, {
      defines: defines(this.info, this.def),
      intBits: this.info.intBits,
      classes,
      apiNames: new Set(Object.keys(api)),
    });
    for (let i = 0; i < 20; i++) this.ctx.problem(`compile-${i}`, null);
    if (res.errors.length) {
      res.errors.slice(0, 20).forEach((e, i) => this.ctx.problem(`compile-${i}`, `Compile error, line ${e.line}: ${e.message}`, "error"));
      this.sys(`✖ Compilation failed — ${res.errors.length} error(s). Upload aborted, the board is not running your sketch.\n`);
      this.status("error", res.errors[0].message, res.errors[0].line);
      this.alive = false;
      return;
    }
    let fns: { setup: (() => Promise<void>) | null; loop: (() => Promise<void>) | null };
    try {
      const names = Object.keys(api);
      const fn = new AsyncFunction(...names, res.js);
      fns = await fn(...names.map((n) => api[n]));
    } catch (e) {
      this.fail(e);
      return;
    }
    if (!this.live(gen)) return;
    this.status("running");
    try {
      if (fns.setup) await fns.setup();
      while (this.live(gen)) {
        if (fns.loop) await fns.loop();
        else await this.sleep(50);
        const y = this.y(gen);
        if (y) await y;
      }
    } catch (e) {
      if (!(e instanceof StopSignal) && this.gen === gen) this.fail(e);
    }
  }

  /** Bootloader takes over for an upload: the sketch stops and all pins float */
  holdReset() {
    this.uploading = true;
    this.alive = false;
    this.gen++;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.pins.clear();
    this.interrupts.clear();
    this.status("uploading");
    this.changed();
  }

  /** Write new firmware into flash; if the board is powered it resets and runs it */
  flash(code: string | null) {
    this.uploading = false;
    if (code !== null) this.code = code;
    this.visKey = "";
    if (!this.powered) return;
    this.wakeReason = "POWERON_RESET";
    this.start();
  }

  stop() {
    this.uploading = false;
    this.alive = false;
    this.powered = false;
    this.gen++;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.pins.clear();
    this.status("stopped");
    this.modem?.setPowerRail(false);
    this.modemPins.clear();
    this.visKey = "";
    this.ctx.vis({ on: false, led: 0, tx: false, rx: false });
  }

  async restart(reason = "SW_CPU_RESET", delayMs = 50) {
    this.alive = false;
    this.gen++;
    this.pins.clear();
    this.changed();
    this.wakeReason = reason;
    await this.sleep(delayMs);
    if (!this.powered) return;
    this.start();
  }
}

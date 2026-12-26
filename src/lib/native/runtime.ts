/**
 * Board runtime for NATIVE firmware: the board's chip is a real program (the user's PlatformIO
 * project compiled with the host compiler against native/esp32-host). This class connects that
 * process to the workbench: it mirrors pin voltages into the chip, applies the chip's pin writes to
 * the circuit, routes UARTs / I²C / CAN, and handles deep sleep, wake-ups and resets.
 */
import type { BoardInfo, DeviceModel, FirmwareInfo, ModelCtx, PartDef, PartInstance, PinDef } from "@/lib/types";
import type { Simulator } from "@/lib/sim/simulator";
import { garble } from "@/lib/sim/format";
import { b64decode, b64encode, type CanFrame, type FwMsg, type HostMsg, type WakeCause } from "./protocol";
import { A7670E, serverOptions } from "./a7670e";

type PinMode = "in" | "out" | "pullup" | "pulldown" | "od";

export class NativeBoardRuntime {
  info: BoardInfo;
  model: DeviceModel;
  uploading = false;
  serial = { baud: 0 };
  modem: A7670E | null = null;

  private pins = new Map<number, { mode: PinMode; v: number }>();
  private gpioPin = new Map<number, string>();
  private pinDef = new Map<string, PinDef>();
  private uarts = new Map<number, { baud: number; rx: number; tx: number }>();
  private twai = { installed: false, started: false, kbps: 0, tx: -1, rx: -1, listen: false, tec: 0 };
  private lastIn = new Map<number, number | null>();
  private es: EventSource | null = null;
  private queue: HostMsg[] = [];
  private flushing = false;
  private powered = false;
  private alive = false;
  /** No firmware process exists (it may already be talking before `alive` is set at launch) */
  private procGone = true;
  private sleeping: { wakeAt: number | null; mask: number; mode: string } | null = null;
  private expectExit = false;
  private session: string;
  private lastTx = -1e9;
  private lastRx = -1e9;
  private visKey = "";
  private gen = 0;

  constructor(
    public sim: Simulator,
    public inst: PartInstance,
    public def: PartDef,
    public fw: FirmwareInfo,
    public ctx: ModelCtx,
  ) {
    this.info = def.board!;
    this.session = `lt-${inst.id}`;
    for (const p of def.pins) {
      this.pinDef.set(p.id, p);
      if (p.gpio !== undefined && !this.gpioPin.has(p.gpio)) this.gpioPin.set(p.gpio, p.id);
    }
    this.model = {
      drive: (pinId: string) => this.drive(pinId),
      onChange: () => this.onNets(),
      tick: (dt: number) => this.tick(dt),
      dispose: () => this.stop(),
      canToMcu: (f: CanFrame) => this.canToMcu(f),
    };
    if (this.info.modem) this.makeModem();
  }

  // ----------------------------------------------------------------- modem
  private makeModem() {
    const m = this.info.modem!;
    this.modem = new A7670E(
      {
        now: () => this.sim.now(),
        send: (text) => {
          for (const [u, cfg] of this.uarts) if (cfg.rx === m.uart.rx) this.push({ t: "uart", u, d: b64encode(cfg.baud === 115200 ? text : garble(text, cfg.baud / 115200)) });
          this.lastRx = this.sim.now();
        },
        log: (msg, dir) => this.ctx.log(`[A7670E] ${msg}`, dir),
      },
      {
        simInserted: !!this.ctx.prop("sim"),
        simPin: false,
        operator: String(this.ctx.prop("operator") ?? "Jazz"),
        rat: "LTE",
        rssiDbm: Number(this.ctx.prop("rssi") ?? -71),
        battery: !!this.ctx.prop("battery"),
        ...serverOptions((k) => this.ctx.prop(k)),
      },
    );
  }

  // ------------------------------------------------------------- transport
  private push(m: HostMsg) {
    // No process to talk to (deep sleep, stopped, re-uploading): drop it, like bytes sent to a
    // powered-down MCU. Inputs are re-sent in full when the firmware starts again.
    if (this.procGone) return;
    this.queue.push(m);
    if (!this.flushing) {
      this.flushing = true;
      queueMicrotask(() => void this.flush());
    }
  }

  private async flush() {
    while (this.queue.length) {
      if (this.procGone) {
        this.queue.length = 0; // the process exited while these were waiting
        break;
      }
      const msgs = this.queue.splice(0, 200);
      try {
        await fetch("/api/native/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ session: this.session, msgs }) });
      } catch {
        /* process gone */
      }
    }
    this.flushing = false;
  }

  // ---------------------------------------------------------------- pins
  private drive(pinId: string) {
    if (!(this.powered || this.sim.analysis)) return null;
    const pd = this.pinDef.get(pinId);
    if (!pd) return null;
    if (pd.kind === "gnd") return { v: 0, strength: 3, r: 0, kind: "supply" as const, src: "GND" };
    if (pd.kind === "power") {
      if (pd.supply === undefined) return null;
      const weak = pd.id === "VIN" || pd.id === "5V" || pd.id === "VBAT";
      return { v: pd.supply, strength: weak ? 2 : 3, r: weak ? 1 : 0.2, kind: "supply" as const, src: pd.label };
    }
    if (pd.gpio === undefined || !this.alive) return null;
    const st = this.pins.get(pd.gpio);
    if (!st) return null;
    const V = this.info.logicV;
    const src = `GPIO${pd.gpio}`;
    if (st.mode === "out") return { v: st.v ? V : 0, strength: 2, r: this.info.gpioOhms, kind: "gpio" as const, src };
    if (st.mode === "od") return st.v ? null : { v: 0, strength: 2, r: this.info.gpioOhms, kind: "gpio" as const, src };
    if (st.mode === "pullup") return { v: V, strength: 1, r: this.info.internalPullupOhms, kind: "pull" as const, src };
    if (st.mode === "pulldown") return { v: 0, strength: 1, r: this.info.internalPullupOhms, kind: "pull" as const, src };
    return null;
  }

  private voltageOf(gpio: number): number | null {
    const pinId = this.gpioPin.get(gpio);
    if (pinId) {
      const s = this.sim.sigOf(this.inst.id, pinId);
      if (s.strength === 0 || !Number.isFinite(s.v)) return null;
      return Math.round(s.v * 1000) / 1000;
    }
    // internal board nets
    if (gpio === 35 && this.info.modem) return this.ctx.prop("battery") ? Math.round((Number(this.ctx.prop("batteryV") ?? 3.95) / 2) * 1000) / 1000 : 0.05;
    if (this.info.modem && gpio === this.info.modem.ring) return this.modem && this.modem.ring() ? 3.3 : 0;
    if (this.info.modem && gpio === this.info.modem.uart.rx) return 3.3;
    const st = this.pins.get(gpio);
    if (st?.mode === "out") return st.v ? 3.3 : 0;
    return null;
  }

  private allInputs(): number[] {
    const set = new Set<number>([...this.gpioPin.keys()]);
    for (const g of this.info.internalGpios ?? []) set.add(g);
    return [...set];
  }

  private sendInputs(force = false) {
    if (!this.alive) return;
    for (const g of this.allInputs()) {
      const v = this.voltageOf(g);
      const prev = this.lastIn.get(g);
      if (!force && prev !== undefined && (prev === v || (prev !== null && v !== null && Math.abs(prev - v) < 0.015))) continue;
      this.lastIn.set(g, v);
      this.push({ t: "in", p: g, v });
    }
  }

  private onNets() {
    this.sendInputs();
    if (this.sleeping) this.checkWake();
    const V = this.info.logicV;
    for (const p of this.def.pins) {
      if (p.gpio === undefined) continue;
      const s = this.sim.sigOf(this.inst.id, p.id);
      const st = this.pins.get(p.gpio);
      this.ctx.problem(`short-${p.id}`, s.conflict ? `Short circuit on GPIO${p.gpio}: the pin drives one level while something else forces another.` : null, "error");
      this.ctx.problem(
        `ov-${p.id}`,
        s.strength >= 1 && s.v > V + 0.4 && st?.mode !== "out" ? `${s.v.toFixed(1)} V on GPIO${p.gpio} — ESP32 pins are 3.3 V only. Use a divider or level shifter.` : null,
        "error",
      );
    }
  }

  private changed() {
    this.sim.invalidate();
    this.sim.resolve();
  }

  private applyModemPin(gpio: number, v: number) {
    const m = this.info.modem;
    if (!m || !this.modem) return;
    if (gpio === m.power) this.modem.setPowerRail(!!v);
    else if (gpio === m.pwrkey) this.modem.setPwrKey(v ? 1 : 0);
    else if (gpio === m.reset) this.modem.setReset(v ? 1 : 0);
    else if (gpio === m.dtr) this.modem.setDtr(v ? 1 : 0);
  }

  // ---------------------------------------------------------- messages in
  private onMsg(m: FwMsg) {
    switch (m.t) {
      case "boot":
        this.ctx.log(`chip booted (${m.cause}${m.chip ? `, ${m.chip}` : ""}) — running ${this.fw.name ?? "firmware"}`, "evt");
        this.sim.hooks.boardStatus(this.inst.id, { state: "running" });
        this.sendInputs(true);
        break;
      case "pin": {
        const prev = this.pins.get(m.p);
        const v = m.v ?? prev?.v ?? 0;
        this.pins.set(m.p, { mode: m.mode, v });
        if (m.mode === "out" || m.mode === "od") this.applyModemPin(m.p, v);
        if (!prev || prev.mode !== m.mode || prev.v !== v) this.changed();
        break;
      }
      case "uart_cfg":
        this.uarts.set(m.u, { baud: m.baud, rx: m.rx, tx: m.tx });
        if (m.u === 0) this.serial.baud = m.baud;
        this.ctx.log(`UART${m.u} ${m.baud} baud · RX GPIO${m.rx} · TX GPIO${m.tx}`, "info");
        break;
      case "uart": {
        const text = b64decode(m.d);
        const cfg = this.uarts.get(m.u);
        if (m.u === 0) {
          this.sim.hooks.serial(this.inst.id, text, "out", cfg?.baud ?? 115200);
          this.lastTx = this.sim.now();
          break;
        }
        if (!cfg) break;
        const mm = this.info.modem;
        if (mm && this.modem && cfg.tx === mm.uart.tx) {
          this.modem.receive(cfg.baud === 115200 ? text : garble(text, 115200 / cfg.baud));
          break;
        }
        const pin = this.gpioPin.get(cfg.tx);
        if (pin) this.ctx.uartSend(pin, text, cfg.baud);
        break;
      }
      case "req":
        if (m.op === "i2c_w") {
          const d = this.i2cFind(m.addr, m.sda, m.scl);
          if (d) (d.i2cWrite as (b: number[]) => void)(m.data);
          this.push({ t: "res", id: m.id, ok: !!d });
        } else if (m.op === "i2c_r") {
          const d = this.i2cFind(m.addr, m.sda, m.scl);
          this.push({ t: "res", id: m.id, data: d ? (d.i2cRead as (n: number) => number[])(m.n) : [] });
        }
        break;
      case "twai":
        if (m.op === "install") Object.assign(this.twai, { installed: true, started: false, kbps: m.kbps ?? 500, tx: m.tx ?? -1, rx: m.rx ?? -1, listen: !!m.listen, tec: 0 });
        else if (m.op === "start") this.twai.started = true;
        else if (m.op === "stop") this.twai.started = false;
        else if (m.op === "uninstall") Object.assign(this.twai, { installed: false, started: false });
        else if (m.op === "recover") this.twai.tec = 0;
        this.ctx.log(`TWAI ${m.op}${m.op === "install" ? ` · ${m.kbps} kbit/s · TX GPIO${m.tx} RX GPIO${m.rx}${m.listen ? " · listen-only" : ""}` : ""}`, "info");
        break;
      case "can_tx": {
        if (!this.twai.started) break;
        const frame: CanFrame = { id: m.id, ext: m.ext, rtr: m.rtr, d: m.d, kbps: this.twai.kbps };
        const pin = this.gpioPin.get(this.twai.tx);
        let acked = false;
        if (pin)
          for (const p of this.sim.peers(this.inst.id, pin)) {
            const fn = p.model.canFromMcu as ((f: CanFrame) => boolean) | undefined;
            if (fn && fn.call(p.model, frame) !== false) acked = true;
          }
        if (!acked) {
          // no ACK on the bus: the TX error counter climbs until bus-off (ISO 11898)
          this.twai.tec = Math.min(256, this.twai.tec + 8);
          this.push({ t: "can_state", state: this.twai.tec >= 256 ? "bus_off" : "running", tec: this.twai.tec, rec: 0 });
          if (this.twai.tec >= 256) this.twai.started = false;
        } else if (this.twai.tec > 0) {
          this.twai.tec = Math.max(0, this.twai.tec - 1);
          this.push({ t: "can_state", state: "running", tec: this.twai.tec, rec: 0 });
        }
        break;
      }
      case "sleep":
        this.expectExit = true;
        this.sleeping = { wakeAt: m.us !== null && m.us !== undefined ? this.sim.now() + m.us / 1000 : null, mask: m.ext1Mask ?? 0, mode: m.ext1Mode ?? "any_high" };
        this.ctx.log(
          `entering deep sleep${m.us ? ` · timer ${(m.us / 1e6).toFixed(0)} s` : ""}${m.ext1Mask ? ` · ext1 wake on GPIO ${this.maskPins(m.ext1Mask).join(", ")} (${m.ext1Mode})` : ""} · ~10 µA`,
          "evt",
        );
        this.sim.hooks.serial(this.inst.id, "\n── the ESP32 is in deep sleep ──\n", "sys", 0);
        break;
      case "restart":
        this.expectExit = true;
        this.ctx.log(`software restart${m.reason ? ` (${m.reason})` : ""}`, "evt");
        break;
      case "fatal":
        this.sim.hooks.serial(this.inst.id, `\r\nGuru Meditation Error: ${m.msg}\r\n`, "err", 115200);
        this.ctx.problem("runtime", `Firmware crashed: ${m.msg}`, "error");
        break;
      case "stderr":
        if (m.text.trim()) this.ctx.log(`[hal] ${m.text.trim()}`, "info");
        break;
      case "exit":
        this.onExit(m.code);
        break;
    }
  }

  private maskPins(mask: number) {
    const out: number[] = [];
    // ext1 masks use bits 32–39, beyond JavaScript's 32-bit bitwise operators
    for (let i = 0; i < 40; i++) if (Math.floor(mask / 2 ** i) % 2 === 1) out.push(i);
    return out;
  }

  private onExit(code: number | null) {
    const wasAlive = this.alive;
    this.alive = false;
    this.procGone = true;
    this.closeEvents();
    this.pins.clear();
    this.uarts.clear();
    this.twai = { installed: false, started: false, kbps: 0, tx: -1, rx: -1, listen: false, tec: 0 };
    this.changed();
    if (!this.powered || this.uploading) return;
    if (this.sleeping) {
      this.sim.hooks.boardStatus(this.inst.id, { state: "halted", message: "deep sleep" });
      this.ctx.vis({ sleeping: true });
      return;
    }
    if (this.expectExit && code === 0) {
      this.expectExit = false;
      void this.launch("sw");
      return;
    }
    if (wasAlive) {
      this.sim.hooks.serial(this.inst.id, `\n⚠ The firmware process exited (code ${code}). The board has halted.\n`, "sys", 0);
      this.sim.hooks.boardStatus(this.inst.id, { state: "halted", message: `exit ${code}` });
    }
  }

  private checkWake() {
    if (!this.sleeping) return;
    const s = this.sleeping;
    if (s.wakeAt !== null && this.sim.now() >= s.wakeAt) return this.wake("timer", 0);
    if (s.mask) {
      const pins = this.maskPins(s.mask);
      const high = pins.filter((g) => (this.voltageOf(g) ?? 0) > 2.0);
      const fire = s.mode === "all_low" ? high.length === 0 : high.length > 0;
      if (fire) {
        let status = 0;
        for (const g of high) status += 2 ** g;
        return this.wake("ext1", status);
      }
    }
  }

  /** Fast-forward the RTC: wake from deep sleep now (as if the timer or a wake pin fired). */
  wakeNow() {
    if (!this.sleeping) return false;
    this.wake("timer", 0);
    return true;
  }

  isSleeping() {
    return !!this.sleeping;
  }

  sleepInfo() {
    if (!this.sleeping) return null;
    return { wakeInMs: this.sleeping.wakeAt === null ? null : Math.max(0, this.sleeping.wakeAt - this.sim.now()), pins: this.maskPins(this.sleeping.mask) };
  }

  private wake(cause: WakeCause, status: number) {
    this.sleeping = null;
    this.ctx.vis({ sleeping: false });
    this.ctx.log(`wake-up: ${cause === "timer" ? "RTC timer" : `ext1 (GPIO ${this.maskPins(status).join(", ")})`}`, "evt");
    void this.launch(cause, status);
  }

  // ------------------------------------------------------------------ I²C / CAN
  private i2cFind(addr: number, sda: number, scl: number): DeviceModel | null {
    const sdaPin = this.gpioPin.get(sda);
    const sclPin = this.gpioPin.get(scl);
    if (!sdaPin || !sclPin) return null;
    const sclNet = this.sim.netId(this.inst.id, sclPin);
    const hits = this.sim
      .peers(this.inst.id, sdaPin)
      .filter((p) => p.pin === "SDA" && typeof p.model.i2cAddr === "function" && this.sim.netId(p.id, "SCL") === sclNet)
      .filter((p) => (p.model.i2cAddr as () => number | null)() === addr);
    return hits[0]?.model ?? null;
  }

  private canToMcu(f: CanFrame): boolean {
    if (!this.alive || !this.twai.installed || !this.twai.started) return false;
    if (f.kbps !== this.twai.kbps) return false; // wrong bit rate: the controller only sees error frames
    this.push({ t: "can_rx", id: f.id, ext: f.ext, rtr: f.rtr, d: f.d });
    return !this.twai.listen; // listen-only controllers receive but never ACK
  }

  // ---------------------------------------------------------------- UART in
  uartReceive(pinId: string, text: string, baud: number) {
    const gpio = this.pinDef.get(pinId)?.gpio;
    if (gpio === undefined || !this.alive) return;
    for (const [u, cfg] of this.uarts) {
      if (cfg.rx !== gpio) continue;
      this.push({ t: "uart", u, d: b64encode(cfg.baud === baud ? text : garble(text, cfg.baud / baud)) });
      this.lastRx = this.sim.now();
    }
  }

  serialInput(text: string) {
    if (!this.alive) return;
    this.push({ t: "uart", u: 0, d: b64encode(text) });
  }

  // --------------------------------------------------------------- visuals
  private tick(dt: number) {
    if (this.modem) {
      this.modem.setOptions({
        simInserted: !!this.ctx.prop("sim"),
        battery: !!this.ctx.prop("battery"),
        operator: String(this.ctx.prop("operator") ?? "Jazz"),
        rssiDbm: Number(this.ctx.prop("rssi") ?? -71),
        ...serverOptions((k) => this.ctx.prop(k)),
      });
      this.modem.tick(dt);
    }
    if (this.sleeping) this.checkWake();
    if (this.alive) this.sendInputs();
    const now = this.sim.now();
    const mi = this.modem?.info();
    const net = mi?.powered ? (mi.registered ? Math.floor(now / 200) % 15 === 0 : Math.floor(now / 500) % 2 === 0) : false;
    const key = `${this.powered}|${now - this.lastTx < 60}|${now - this.lastRx < 60}|${net}|${!!this.sleeping}|${!!mi?.powered}`;
    if (key !== this.visKey) {
      this.visKey = key;
      this.ctx.vis({ on: this.powered, tx: now - this.lastTx < 60, rx: now - this.lastRx < 60, net, sleeping: !!this.sleeping, modemOn: !!mi?.powered, led: 0 });
    }
  }

  // ------------------------------------------------------------- lifecycle
  private closeEvents() {
    this.es?.close();
    this.es = null;
  }

  private async launch(wake: WakeCause, ext1Status = 0) {
    const gen = ++this.gen;
    if (!this.fw.binary) {
      this.sim.hooks.serial(this.inst.id, "⚠ No compiled firmware on this board. Press Upload in the Code tab.\n", "sys", 0);
      this.sim.hooks.boardStatus(this.inst.id, { state: "error", message: "no firmware" });
      return;
    }
    this.closeEvents();
    this.lastIn.clear();
    this.expectExit = false;
    this.procGone = false;
    this.sim.hooks.boardStatus(this.inst.id, { state: "booting" });
    const es = new EventSource(`/api/native/events?session=${encodeURIComponent(this.session)}`);
    this.es = es;
    es.onmessage = (ev) => {
      if (gen !== this.gen) return;
      try {
        this.onMsg(JSON.parse(ev.data) as FwMsg);
      } catch {
        /* ignore malformed */
      }
    };
    try {
      const r = await fetch("/api/native/start", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ session: this.session, binary: this.fw.binary, wake, ext1Status }),
      });
      const j = (await r.json()) as { ok: boolean; error?: string };
      if (gen !== this.gen) return;
      if (!j.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      this.alive = true;
      this.sendInputs(true);
    } catch (e) {
      this.sim.hooks.serial(this.inst.id, `⚠ Could not start the native firmware: ${String((e as Error).message ?? e)}\n   (Native firmware runs on your computer through the dev server — start the app with \`npm run dev\`.)\n`, "sys", 0);
      this.sim.hooks.boardStatus(this.inst.id, { state: "error", message: "native runner unavailable" });
    }
  }

  start() {
    this.powered = true;
    this.sleeping = null;
    this.uploading = false;
    this.ctx.vis({ on: true });
    void this.launch("poweron");
  }

  private kill() {
    this.gen++;
    this.alive = false;
    this.procGone = true;
    this.closeEvents();
    void fetch("/api/native/stop", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ session: this.session }) }).catch(() => {});
  }

  stop() {
    this.powered = false;
    this.uploading = false;
    this.sleeping = null;
    this.kill();
    this.pins.clear();
    this.modem?.setPowerRail(false);
    this.sim.hooks.boardStatus(this.inst.id, { state: "stopped" });
    this.visKey = "";
    this.ctx.vis({ on: false, tx: false, rx: false, net: false, sleeping: false, modemOn: false });
  }

  holdReset() {
    this.uploading = true;
    this.kill();
    this.pins.clear();
    this.sim.hooks.boardStatus(this.inst.id, { state: "uploading" });
    this.changed();
  }

  setFirmware(fw: FirmwareInfo) {
    this.fw = fw;
  }

  flash(_code: string | null) {
    void _code;
    this.uploading = false;
    if (!this.powered) return;
    this.sleeping = null;
    void this.launch("poweron");
  }

  restart() {
    void this.launch("sw");
  }
}

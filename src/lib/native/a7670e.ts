/**
 * SIMCom A7670E (A76XX series) LTE Cat-1 modem emulator, as fitted on the LilyGO T-A7670E.
 *
 * It speaks the AT command set the TrackerPro firmware uses (src/modem.cpp + src/uploader.cpp):
 * power-on via PWRKEY, boot URCs, SIM / registration queries, PDP activation, NITZ clock, SSL config,
 * and the full HTTP(S) client flow (HTTPINIT → HTTPPARA → HTTPDATA/DOWNLOAD → HTTPACTION URC →
 * HTTPREAD framing → HTTPTERM). Behind the HTTP client sits either a stand-in for TrackerPro's
 * next-server `POST /api/v1/telemetry` (same status codes, error envelope and `commands` list) or,
 * with `server: "forward"`, your real server: requests go out through the dev server
 * (/api/native/http) to `forwardUrl`, like a public tunnel to your machine.
 *
 * Timings follow the A76XX hardware design guide / AT manual: boot ≈ 4–6 s after a PWRKEY pulse,
 * SIM ready ≈ 1.5 s after RDY, LTE attach a few seconds later depending on signal, HTTPS POST ≈ 1–2 s.
 * Without the 18650 cell fitted the modem browns out on its first transmit burst and reboots.
 */
import { coverage, formatIssues, parseIngestBody } from "./trackerpro-schema";
import type { LogDir } from "@/lib/types";

export interface ModemHost {
  now(): number;
  send(text: string): void;
  log(msg: string, dir: LogDir): void;
}

export interface ModemOptions {
  simInserted: boolean;
  simPin: boolean;
  operator: string;
  rat: "LTE" | "GSM";
  rssiDbm: number;
  battery: boolean;
  /**
   * accept        – stand-in for next-server: 201 when X-Device-Id and X-Device-Key are present (401 "required" otherwise)
   * auth-required – the server doesn't know this device/key: always 401 "Invalid device credentials"
   * down          – the server can't be reached: +HTTPACTION 714 (connect socket failed)
   * forward       – a real server: each request is made for real, to `forwardUrl`
   */
  server: ServerMode;
  /**
   * Base URL that "the internet" delivers forwarded requests to: the scheme and host of the URL the
   * firmware asked for are replaced, the path and query are kept. Empty = the firmware's own URL.
   */
  forwardUrl: string;
}

export type ServerMode = "accept" | "auth-required" | "down" | "forward";

/** Server settings from a board's props (`server`, `forwardUrl`) */
export function serverOptions(prop: (k: string) => unknown): Pick<ModemOptions, "server" | "forwardUrl"> {
  const s = String(prop("server") ?? "accept");
  const modes: ServerMode[] = ["accept", "auth-required", "down", "forward"];
  return { server: modes.includes(s as ServerMode) ? (s as ServerMode) : "accept", forwardUrl: String(prop("forwardUrl") ?? "") };
}

/** Telemetry frames in a request body: { frames: [...] } or a single frame */
function framesOf(body: string): Record<string, unknown>[] {
  try {
    const p = JSON.parse(body) as { frames?: unknown };
    if (Array.isArray(p?.frames)) return p.frames as Record<string, unknown>[];
    return p && typeof p === "object" ? [p as Record<string, unknown>] : [];
  } catch {
    return [];
  }
}

type ForwardResult = { ok: boolean; status?: number; body?: string; contentType?: string; error?: string; detail?: string; ms?: number };

type State = "off" | "booting" | "on" | "shutting";

interface HttpSession {
  init: boolean;
  url: string;
  content: string;
  accept: string;
  userdata: string;
  ssl: number;
  body: string;
  status: number;
  respBody: string;
  respHeaders: string;
}

const PLMN: Record<string, string> = { Jazz: "410-01", Ufone: "410-03", Zong: "410-04", Telenor: "410-06" };

const freshHttp = (): HttpSession => ({ init: false, url: "", content: "", accept: "", userdata: "", ssl: -1, body: "", status: 0, respBody: "", respHeaders: "" });

/** Split AT parameters on commas outside double quotes and strip the quotes */
function params(s: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (const c of s) {
    if (c === '"') {
      q = !q;
      continue;
    }
    if (c === "," && !q) {
      out.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  out.push(cur.trim());
  return out;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

export class A7670E {
  private o: ModemOptions;
  private state: State = "off";
  private stateUntil = 0;
  private rail = false;
  private pwrKey = 0;
  private pwrKeyHighAt = 0;
  private resetLevel = 0;
  private resetHighAt = 0;
  private dtr = 0;
  private echo = true;
  private cmee = 0;
  private cfun = 1;
  private inbuf = "";
  private outq: { at: number; text: string }[] = [];
  private lastAt = 0;
  private data: { kind: "http" | "cert"; need: number; buf: string; deadline: number; name?: string } | null = null;
  private bootAt = 0;
  private simReadyAt = Infinity;
  private regAt = Infinity;
  private nitzAt = Infinity;
  private nitzSynced = false;
  private regAnnounced = false;
  private ctzu = false;
  private pdpUp = false;
  private apn = "";
  private http: HttpSession = freshHttp();
  private queued: { id: string; type: string }[] = [];
  private posts = 0;
  private lastStatus = 0;
  private lastBody = "";
  private ignoredLogAt = -1e9;
  private csqJitter = 0;
  private certs = new Set<string>();

  constructor(
    private host: ModemHost,
    opts: ModemOptions,
  ) {
    this.o = { ...opts };
  }

  setOptions(o: Partial<ModemOptions>) {
    const wasSim = this.o.simInserted;
    this.o = { ...this.o, ...o };
    if (wasSim && !this.o.simInserted && this.state === "on") {
      this.simReadyAt = Infinity;
      this.regAt = Infinity;
      this.pdpUp = false;
      this.urc("\r\n+CPIN: SIM REMOVED\r\n", 50);
      this.host.log("SIM removed — network lost", "warn");
    }
    if (!wasSim && this.o.simInserted && this.state === "on") this.scheduleSim(this.host.now());
  }

  // ------------------------------------------------------------------ pins
  setPowerRail(on: boolean) {
    if (on === this.rail) return;
    this.rail = on;
    if (!on) {
      if (this.state !== "off") this.host.log("BOARD_POWERON low → modem supply cut", "evt");
      this.powerDown();
    } else this.host.log("BOARD_POWERON high → modem supply on (press PWRKEY to boot)", "evt");
  }

  setPwrKey(level: 0 | 1) {
    const now = this.host.now();
    if (level === this.pwrKey) return;
    this.pwrKey = level;
    if (level) {
      this.pwrKeyHighAt = now;
      return;
    }
    const held = now - this.pwrKeyHighAt;
    if (!this.rail) {
      this.host.log(`PWRKEY pulse (${Math.round(held)} ms) ignored — modem supply (BOARD_POWERON) is off`, "warn");
      return;
    }
    if (this.state === "off" && held >= 50) this.boot(now, "PWRKEY");
    else if (this.state === "on" && held >= 2500) {
      this.host.log(`PWRKEY held ${Math.round(held)} ms → normal power down`, "evt");
      this.urc("\r\nNORMAL POWER DOWN\r\n", 10);
      this.state = "shutting";
      this.stateUntil = now + 1500;
    }
  }

  setReset(level: 0 | 1) {
    const now = this.host.now();
    if (level === this.resetLevel) return;
    this.resetLevel = level;
    if (level) {
      this.resetHighAt = now;
      return;
    }
    if (now - this.resetHighAt >= 50 && this.rail && this.state !== "off") {
      this.host.log(`RESET pulse (${Math.round(now - this.resetHighAt)} ms) → module restart`, "evt");
      this.boot(now, "RESET");
    }
  }

  setDtr(level: 0 | 1) {
    if (level === this.dtr) return;
    this.dtr = level;
    this.host.log(level ? "DTR high (UART sleep allowed when CSCLK=1)" : "DTR low (UART kept awake)", "evt");
  }

  ring(): number {
    return 1;
  }

  queueCommand(type: "lock" | "unlock" | "flash_lights") {
    const id = "cmd_" + Array.from({ length: 12 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
    // like next-server: a new lock/unlock replaces one that hasn't been delivered yet
    if (type !== "flash_lights") this.queued = this.queued.filter((c) => c.type === "flash_lights");
    this.queued.push({ id, type });
    this.host.log(`server: remote command "${type}" queued (${id}) — delivered with the next telemetry response`, "info");
  }

  info() {
    return {
      powered: this.state === "on",
      registered: this.registered(),
      operator: this.registered() ? this.o.operator : "",
      rssiDbm: this.state === "on" && this.searching() ? this.o.rssiDbm : 0,
      httpPosts: this.posts,
      lastStatus: this.lastStatus,
      lastBody: this.lastBody,
      ringActive: false,
    };
  }

  // ------------------------------------------------------------- lifecycle
  private powerDown() {
    this.state = "off";
    this.outq = [];
    this.inbuf = "";
    this.data = null;
    this.http = freshHttp();
    this.simReadyAt = this.regAt = this.nitzAt = Infinity;
    this.nitzSynced = false;
    this.regAnnounced = false;
    this.pdpUp = false;
  }

  private boot(now: number, why: string) {
    this.powerDown();
    this.state = "booting";
    this.bootAt = now;
    this.stateUntil = now + 4200 + Math.random() * 1500;
    this.echo = true;
    this.cmee = 0;
    this.cfun = 1;
    this.ctzu = false;
    this.csqJitter = 0;
    this.host.log(`${why} → booting A7670E (≈${((this.stateUntil - now) / 1000).toFixed(1)} s)`, "evt");
  }

  private scheduleSim(t: number) {
    if (!this.o.simInserted || this.o.simPin) return;
    this.simReadyAt = t;
    const extra = this.o.rssiDbm < -112 ? Infinity : Math.max(0, (-this.o.rssiDbm - 85) * 250);
    this.regAt = t + 2200 + Math.random() * 1500 + extra;
  }

  private ready(now: number) {
    this.state = "on";
    this.host.log("boot complete: RDY", "evt");
    this.lastAt = now;
    this.urc("\r\nRDY\r\n", 0);
    this.urc("\r\n*ATREADY: 1\r\n", 200);
    if (!this.o.simInserted) this.urc("\r\n+CPIN: SIM REMOVED\r\n", 1500);
    else if (this.o.simPin) this.urc("\r\n+CPIN: SIM PIN\r\n", 1500);
    else {
      this.urc("\r\n+CPIN: READY\r\n", 1500);
      this.scheduleSim(now + 1500);
    }
    this.urc("\r\nSMS DONE\r\n", 3500);
    this.urc("\r\nPB DONE\r\n", 4300);
  }

  private brownout(why: string) {
    this.host.log(`⚡ brown-out during ${why}: no 18650 cell fitted, the 5 V input can't supply the ≈2 A transmit peak — modem reset`, "err");
    const now = this.host.now();
    this.powerDown();
    this.state = "booting";
    this.bootAt = now;
    this.stateUntil = now + 5000 + Math.random() * 1000;
  }

  private simReady() {
    return this.state === "on" && this.host.now() >= this.simReadyAt;
  }
  private searching() {
    return this.simReady() && this.cfun === 1;
  }
  private registered() {
    return this.searching() && this.host.now() >= this.regAt;
  }

  tick(dtMs: number) {
    void dtMs;
    const now = this.host.now();
    if (this.state === "booting" && now >= this.stateUntil) {
      if (this.rail) this.ready(now);
      else this.powerDown();
    }
    if (this.state === "shutting" && now >= this.stateUntil) {
      this.host.log("powered down", "evt");
      this.powerDown();
    }
    if (this.state === "on") {
      if (!this.o.battery && now >= this.regAt && this.regAt !== Infinity) {
        this.brownout("LTE attach");
        return;
      }
      if (this.registered() && !this.regAnnounced) {
        this.regAnnounced = true;
        if (this.o.rat === "LTE") this.pdpUp = true; // LTE attach brings up the default bearer
        this.nitzAt = now + 800 + Math.random() * 1500;
        this.host.log(`registered on ${this.o.operator} (${PLMN[this.o.operator] ?? "410-01"}, ${this.o.rat}, ${this.o.rssiDbm} dBm)`, "evt");
      }
      if (now >= this.nitzAt) {
        this.nitzAt = Infinity;
        this.nitzSynced = true;
        if (this.ctzu) {
          const d = new Date();
          const tz = -d.getTimezoneOffset() / 15;
          this.urc(`\r\n*PSUTTZ: ${d.getFullYear()},${d.getMonth() + 1},${d.getDate()},${d.getUTCHours()},${d.getUTCMinutes()},${d.getUTCSeconds()},"${tz >= 0 ? "+" : "-"}${Math.abs(tz)}",0\r\n`, 0);
          this.urc(`\r\nDST: 0\r\n`, 20);
        }
      }
      if (this.data && now > this.data.deadline) {
        this.host.log(`${this.data.kind === "http" ? "HTTPDATA" : "CCERTDOWN"}: only ${this.data.buf.length} of ${this.data.need} bytes before the timeout`, "err");
        this.data = null;
        this.emit("\r\nERROR\r\n", 0);
      }
    }
    while (this.outq.length && this.outq[0].at <= now) {
      const o = this.outq.shift()!;
      if (this.state === "on" || this.state === "shutting") this.host.send(o.text);
    }
  }

  // ---------------------------------------------------------------- output
  /** Command responses: FIFO after any response still queued */
  private emit(text: string, delayMs: number) {
    const now = this.host.now();
    const at = Math.max(now, this.lastAt) + delayMs;
    this.lastAt = at;
    this.enqueue(at, text);
  }

  /** Unsolicited result codes: absolute time, independent of the response queue */
  private urc(text: string, delayMs: number) {
    this.enqueue(this.host.now() + delayMs, text);
  }

  private enqueue(at: number, text: string) {
    let i = this.outq.length;
    while (i > 0 && this.outq[i - 1].at > at) i--;
    this.outq.splice(i, 0, { at, text });
  }

  private reply(lines: string[], delayMs = 15, logIt = true) {
    let t = "";
    for (const l of lines) t += `\r\n${l}\r\n`;
    this.emit(t, delayMs);
    if (logIt) for (const l of lines) if (l) this.host.log(`▶ ${l.length > 160 ? l.slice(0, 160) + "…" : l}`, "tx");
  }

  private ok(info: string[] = [], delayMs = 15) {
    this.reply([...info, "OK"], delayMs);
  }

  private cme(code: number, text: string, delayMs = 20) {
    this.reply([this.cmee === 2 ? `+CME ERROR: ${text}` : this.cmee === 1 ? `+CME ERROR: ${code}` : "ERROR"], delayMs);
  }

  private error(delayMs = 20) {
    this.reply(["ERROR"], delayMs);
  }

  // ----------------------------------------------------------------- input
  receive(text: string) {
    if (this.state !== "on") {
      const now = this.host.now();
      if (text.trim() && now - this.ignoredLogAt > 3000) {
        this.ignoredLogAt = now;
        this.host.log(
          this.state === "booting" ? `◀ ${JSON.stringify(text.trim().slice(0, 24))} ignored — still booting` : `◀ ${JSON.stringify(text.trim().slice(0, 24))} — modem is off (no answer)`,
          "rx",
        );
      }
      return;
    }
    this.inbuf += text;
    for (;;) {
      if (this.data) {
        const take = Math.min(this.data.need - this.data.buf.length, this.inbuf.length);
        this.data.buf += this.inbuf.slice(0, take);
        this.inbuf = this.inbuf.slice(take);
        if (this.data.buf.length < this.data.need) return;
        const d = this.data;
        this.data = null;
        if (d.kind === "http") {
          this.http.body = d.buf;
          this.host.log(`◀ [${d.need} bytes of request body]`, "rx");
          this.ok([], 30);
        } else {
          this.certs.add(d.name ?? "cert");
          this.host.log(`◀ [${d.need} bytes of PEM certificate "${d.name}"]`, "rx");
          this.ok([], 60);
        }
        continue;
      }
      const m = this.inbuf.match(/[\r\n]/);
      if (!m || m.index === undefined) {
        if (this.inbuf.length > 4096) this.inbuf = "";
        return;
      }
      const line = this.inbuf.slice(0, m.index);
      this.inbuf = this.inbuf.slice(m.index + 1);
      if (line.trim()) this.exec(line.trim());
    }
  }

  private exec(raw: string) {
    if (!/^AT/i.test(raw)) {
      this.host.log(`◀ ${JSON.stringify(raw.slice(0, 40))} (not an AT command, ignored)`, "rx");
      return;
    }
    if (this.echo) this.emit(raw + "\r", 1);
    this.host.log(`◀ ${raw.length > 200 ? raw.slice(0, 200) + "…" : raw}`, "rx");
    const c = raw.slice(2);
    const C = c.toUpperCase();
    const now = this.host.now();

    // basic
    if (C === "") return this.ok();
    if (/^E[01]$/.test(C)) {
      this.echo = C === "E1";
      return this.ok();
    }
    if (C === "I" || C === "+SIMCOMATI")
      return this.ok(["Manufacturer: SIMCOM INCORPORATED", "Model: A7670E-LASE", "Revision: A7670M7_V1.11.1", "IMEI: 860123045678901", "+GCAP: +CGSM,+FCLASS,+DS"]);
    if (C === "+CGMI") return this.ok(["SIMCOM INCORPORATED"]);
    if (C === "+CGMM") return this.ok(["A7670E-LASE"]);
    if (C === "+CGMR") return this.ok(["+CGMR: A7670M7_V1.11.1"]);
    if (C === "+CGSN" || C === "+GSN" || C === "+SIMEI?") return this.ok(["860123045678901"]);
    if (C.startsWith("+CMEE=")) {
      this.cmee = Number(c.slice(6)) || 0;
      return this.ok();
    }
    if (C.startsWith("+CTZU=")) {
      this.ctzu = c.slice(6).trim() === "1";
      return this.ok();
    }
    if (C === "+CTZU?") return this.ok([`+CTZU: ${this.ctzu ? 1 : 0}`]);
    if (C === "+CSCLK?" ) return this.ok(["+CSCLK: 0"]);
    if (C.startsWith("+CSCLK=")) return this.ok();
    if (C === "+CBC") return this.ok([`+CBC: ${this.o.battery ? "3.98V" : "0.00V"}`]);
    if (C === "+CPMUTEMP") return this.ok(["+CPMUTEMP: 34"]);
    if (C === "+CFUN?") return this.ok([`+CFUN: ${this.cfun}`]);
    if (C.startsWith("+CFUN=")) {
      const p = params(c.slice(6));
      const f = Number(p[0]);
      if (p[1] === "1" || f === 6) {
        this.ok([], 200);
        this.boot(now, "AT+CFUN reset");
        return;
      }
      this.cfun = f === 0 || f === 4 ? f : 1;
      if (this.cfun !== 1) {
        this.pdpUp = false;
        this.regAt = Infinity;
        this.regAnnounced = false;
      } else if (this.o.simInserted && !this.o.simPin) this.scheduleSim(now);
      return this.ok([], 800);
    }
    if (C === "+CRESET") {
      this.ok([], 50);
      this.boot(now + 60, "AT+CRESET");
      return;
    }
    if (C === "+CPOF") {
      this.ok([], 50);
      this.host.log("AT+CPOF → powering down", "evt");
      this.state = "shutting";
      this.stateUntil = now + 1500;
      return;
    }

    // SIM
    if (C === "+CPIN?") {
      if (!this.o.simInserted) return this.cme(10, "SIM not inserted");
      if (this.o.simPin) return this.ok(["+CPIN: SIM PIN"]);
      if (now < this.simReadyAt) return this.cme(14, "SIM busy");
      return this.ok(["+CPIN: READY"]);
    }
    if (C.startsWith("+CPIN=")) {
      if (!this.o.simInserted) return this.cme(10, "SIM not inserted");
      this.o.simPin = false;
      this.scheduleSim(now + 400);
      return this.ok([], 300);
    }
    if (C === "+CCID" || C === "+CICCID" || C === "+ICCID") {
      if (!this.simReady()) return this.cme(10, "SIM not inserted");
      return this.ok(["+ICCID: 89920100002456781234"]);
    }
    if (C === "+CIMI") {
      if (!this.simReady()) return this.cme(10, "SIM not inserted");
      return this.ok([`${(PLMN[this.o.operator] ?? "410-01").replace("-", "")}0123456789`]);
    }
    if (C === "+CNUM") return this.ok([]);

    // network
    if (C === "+CSQ") {
      if (!this.searching() || now < this.simReadyAt + 800) return this.ok(["+CSQ: 99,99"]);
      this.csqJitter = Math.max(-2, Math.min(2, this.csqJitter + Math.round(Math.random() * 2 - 1)));
      const rssi = Math.max(0, Math.min(31, Math.round((this.o.rssiDbm + 113) / 2) + this.csqJitter));
      return this.ok([`+CSQ: ${rssi},99`]);
    }
    if (C === "+CEREG?" || C === "+CGREG?" || C === "+CREG?") {
      const name = C.slice(1, -1);
      let stat = 0;
      if (this.searching()) {
        const lte = this.o.rat === "LTE";
        const applies = name === "CEREG" ? lte : name === "CGREG" ? !lte : true;
        stat = this.registered() ? (applies ? 1 : 0) : 2;
        if (name === "CREG" && this.registered()) stat = 1;
      }
      return this.ok([`+${name}: 0,${stat}`]);
    }
    if (C.startsWith("+CEREG=") || C.startsWith("+CGREG=") || C.startsWith("+CREG=")) return this.ok();
    if (C.startsWith("+COPS=")) return this.ok();
    if (C === "+COPS?") {
      if (!this.registered()) return this.ok(["+COPS: 0"]);
      return this.ok([`+COPS: 0,0,"${this.o.operator}",${this.o.rat === "LTE" ? 7 : 0}`]);
    }
    if (C === "+CPSI?") {
      if (!this.registered()) return this.ok([this.searching() ? "+CPSI: NO SERVICE,Online" : "+CPSI: NO SERVICE,Offline"]);
      const plmn = PLMN[this.o.operator] ?? "410-01";
      const rsrp = Math.round(this.o.rssiDbm * 10 - 80);
      return this.ok([
        this.o.rat === "LTE"
          ? `+CPSI: LTE,Online,${plmn},0x1E78,27447297,250,EUTRAN-BAND3,1300,5,5,-94,${rsrp},-781,15`
          : `+CPSI: GSM,Online,${plmn},0x0D4B,24873,48 EGSM 900,${this.o.rssiDbm},0,40-40`,
      ]);
    }
    if (C === "+CNMP?") return this.ok(["+CNMP: 2"]);
    if (C.startsWith("+CNMP=")) return this.ok();
    if (C.startsWith("+CGDCONT=")) {
      const p = params(c.slice(9));
      this.apn = p[2] ?? "";
      return this.ok();
    }
    if (C === "+CGDCONT?") return this.ok([`+CGDCONT: 1,"IP","${this.apn}","0.0.0.0",0,0,0,0`]);
    if (C.startsWith("+CGAUTH=")) return this.ok();
    if (C === "+CGACT?") return this.ok([`+CGACT: 1,${this.pdpUp ? 1 : 0}`]);
    if (C.startsWith("+CGACT=")) {
      const p = params(c.slice(7));
      if (p[0] === "0") {
        this.pdpUp = false;
        return this.ok([], 300);
      }
      if (!this.registered()) return this.cme(30, "no network service", 4000);
      if (!this.o.battery) {
        this.brownout("PDP activation");
        return;
      }
      this.pdpUp = true;
      return this.ok([], 600 + Math.random() * 900);
    }
    if (C === "+CGPADDR" || C === "+CGPADDR=1") {
      return this.ok([`+CGPADDR: 1,${this.pdpUp ? "10.142.37.118" : "0.0.0.0"}`]);
    }
    if (C === "+CCLK?") {
      const d = new Date();
      if (!this.ctzu || !this.nitzSynced) {
        const s = Math.floor((now - this.bootAt) / 1000);
        return this.ok([`+CCLK: "04/01/01,00:${pad2(Math.floor(s / 60) % 60)}:${pad2(s % 60)}+00"`]);
      }
      const tz = -d.getTimezoneOffset() / 15;
      return this.ok([
        `+CCLK: "${pad2(d.getFullYear() % 100)}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())},${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}${tz >= 0 ? "+" : "-"}${pad2(Math.abs(tz))}"`,
      ]);
    }

    // SSL
    if (C.startsWith("+CSSLCFG=")) return this.ok();
    if (C.startsWith("+CCERTDOWN=")) {
      const p = params(c.slice(11));
      const n = Number(p[1]);
      if (!p[0] || !(n > 0)) return this.error();
      this.data = { kind: "cert", need: n, buf: "", deadline: now + 10000, name: p[0] };
      this.emit("\r\n>", 30);
      this.host.log("▶ >", "tx");
      return;
    }
    if (C === "+CCERTLIST") return this.ok([...this.certs].map((n) => `+CCERTLIST: "${n}"`));

    // HTTP
    if (C === "+HTTPINIT") {
      if (this.http.init) return this.error();
      if (!this.pdpUp) return this.error(300);
      this.http = { ...freshHttp(), init: true };
      return this.ok([], 80);
    }
    if (C === "+HTTPTERM") {
      if (!this.http.init) return this.error();
      this.http = freshHttp();
      return this.ok([], 40);
    }
    if (C.startsWith("+HTTPPARA=")) {
      if (!this.http.init) return this.error();
      const body = c.slice(10);
      const comma = body.indexOf(",");
      const key = params(body.slice(0, comma))[0]?.toUpperCase();
      const valRaw = body.slice(comma + 1).trim();
      const val = valRaw.startsWith('"') && valRaw.endsWith('"') ? valRaw.slice(1, -1) : valRaw;
      switch (key) {
        case "URL":
          this.http.url = val;
          break;
        case "CONTENT":
          this.http.content = val;
          break;
        case "ACCEPT":
          this.http.accept = val;
          break;
        case "USERDATA":
          // A76XX keeps one USERDATA string: a second HTTPPARA replaces the first.
          this.http.userdata = val;
          break;
        case "SSLCFG":
          this.http.ssl = Number(val);
          break;
        case "CONNECTTO":
        case "RECVTO":
        case "READMODE":
        case "BREAK":
        case "BREAKEND":
          break;
        default:
          return this.error();
      }
      return this.ok();
    }
    if (C.startsWith("+HTTPDATA=")) {
      if (!this.http.init) return this.error();
      const p = params(c.slice(10));
      const n = Number(p[0]);
      const secs = Number(p[1]) || 10;
      if (!(n >= 0) || n > 153600) return this.error();
      this.data = { kind: "http", need: n, buf: "", deadline: now + secs * 1000, name: undefined };
      this.emit("\r\nDOWNLOAD\r\n", 20);
      this.host.log("▶ DOWNLOAD", "tx");
      if (n === 0) {
        this.data = null;
        this.http.body = "";
        this.ok([], 30);
      }
      return;
    }
    if (C.startsWith("+HTTPACTION=")) {
      if (!this.http.init || !this.http.url) return this.error();
      const method = Number(c.slice(12));
      this.ok([], 20);
      if (!this.o.battery) {
        this.brownout("HTTP transmit");
        return;
      }
      this.httpAction(method);
      return;
    }
    if (C === "+HTTPHEAD") {
      if (!this.http.init || !this.http.status) return this.error();
      this.reply([`+HTTPHEAD: ${this.http.respHeaders.length}`], 20);
      this.emit(this.http.respHeaders + "\r\n", 5);
      return this.ok([], 5);
    }
    if (C === "+HTTPREAD?") {
      if (!this.http.init) return this.error();
      return this.ok([`+HTTPREAD: LEN,${this.http.respBody.length}`]);
    }
    if (C.startsWith("+HTTPREAD=")) {
      if (!this.http.init) return this.error();
      const p = params(c.slice(10));
      const start = p.length > 1 ? Number(p[0]) : 0;
      const len = Number(p.length > 1 ? p[1] : p[0]);
      const chunk = this.http.respBody.slice(start, start + len);
      this.ok([], 20);
      this.emit(`\r\n+HTTPREAD: ${chunk.length}\r\n${chunk}\r\n+HTTPREAD: 0\r\n`, 30);
      this.host.log(`▶ +HTTPREAD: ${chunk.length} · ${chunk.slice(0, 140)}${chunk.length > 140 ? "…" : ""} · +HTTPREAD: 0`, "tx");
      return;
    }

    this.host.log(`unsupported command AT${c}`, "warn");
    return this.error();
  }

  // ------------------------------------------------------------ server side
  private httpAction(method: number) {
    const url = this.http.url;
    const m = url.match(/^(https?):\/\/([^/:]+)(?::(\d+))?(\/[^?#]*)?/i);
    const methodName = ["GET", "POST", "HEAD", "DELETE", "PUT"][method] ?? "GET";
    const tls = m?.[1].toLowerCase() === "https";
    const latency = (tls ? 900 : 400) + Math.random() * (tls ? 900 : 400) + Math.max(0, (-this.o.rssiDbm - 90) * 30);
    const finish = (status: number, body: string, contentType = "application/json", delay = latency) => {
      this.http.status = status;
      this.http.respBody = body;
      this.http.respHeaders = status >= 700 ? "" : `HTTP/1.1 ${status}\r\ncontent-type: ${contentType}\r\ncontent-length: ${body.length}\r\ndate: ${new Date().toUTCString()}\r\n`;
      this.lastStatus = status;
      this.urc(`\r\n+HTTPACTION: ${method},${status},${body.length}\r\n`, Math.max(delay, this.lastAt - this.host.now() + 5));
      this.host.log(`▶ +HTTPACTION: ${method},${status},${body.length}`, "tx");
    };
    if (!m) return finish(702, "");
    const host = m[2].toLowerCase();
    if (!this.pdpUp || !this.registered()) {
      this.host.log(`${methodName} ${url} → no network (PDP context inactive)`, "err");
      return finish(717, "");
    }
    if (tls && this.http.ssl < 0) this.host.log(`HTTPS URL without HTTPPARA "SSLCFG" — the A76XX uses SSL context 0 defaults`, "warn");
    if (host === "localhost" || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) {
      this.host.log(
        `${methodName} ${url} → can't connect: the modem is on the cellular network, so "${host}" (your computer / LAN) is unreachable. Use a public URL or a tunnel (docs/hardware/firmware.md).`,
        "err",
      );
      return finish(714, "");
    }
    if (this.o.server === "down") {
      this.host.log(`${methodName} ${url} → server unreachable (TCP connect failed)`, "err");
      return finish(714, "");
    }
    const path = m[4] ?? "/";
    if (this.o.server === "forward") {
      void this.forward(methodName, url, path, finish);
      return;
    }

    // ---- stand-in for next-server
    const headers = new Map<string, string>();
    for (const h of this.http.userdata.split("\\r\\n")) {
      const i = h.indexOf(":");
      if (i > 0) headers.set(h.slice(0, i).trim().toLowerCase(), h.slice(i + 1).trim());
    }
    const err = (status: number, message: string) => JSON.stringify({ error: { message } });
    let status = 201;
    let resp = "";
    let frames: Record<string, unknown>[] = [];
    let validation: ReturnType<typeof parseIngestBody> | null = null;
    if (methodName !== "POST" || path.replace(/\/+$/, "") !== "/api/v1/telemetry") {
      status = 404;
      resp = err(404, "Not found");
    } else {
      const id = headers.get("x-device-id")?.trim().toUpperCase();
      const key = headers.get("x-device-key");
      if (!id || !key) {
        status = 401;
        resp = err(401, "Device credentials required");
      } else if (this.o.server === "auth-required") {
        status = 401;
        resp = err(401, "Invalid device credentials");
      } else {
        let parsed: unknown = null;
        try {
          parsed = JSON.parse(this.http.body);
        } catch {
          parsed = null;
        }
        if (!parsed || typeof parsed !== "object") {
          status = 400;
          resp = err(400, "Request body must be valid JSON");
        } else {
          const p = parsed as { frames?: unknown };
          frames = (Array.isArray(p.frames) ? p.frames : [parsed]) as Record<string, unknown>[];
          const bad = frames.find((f) => String(f?.deviceId ?? "").toUpperCase() !== id);
          if (!frames.length || frames.length > 500) {
            status = 400;
            resp = err(400, "Expected one frame or { frames: [...] } with 1–500 frames");
          } else if (bad) {
            status = 400;
            resp = err(400, `Frame deviceId "${String(bad?.deviceId ?? "")}" must match X-Device-Id "${id}"`);
          } else if (!(validation = parseIngestBody(parsed)).success) {
            // exactly what the TrackerPro server's zod schema would reject
            const issues = validation.error.issues;
            status = 400;
            resp = JSON.stringify({ error: { message: "Validation failed", details: issues.slice(0, 10) } });
            this.host.log(`server: 400 Validation failed — ${formatIssues(issues, 4)}${issues.length > 4 ? ` (+${issues.length - 4} more)` : ""}`, "err");
          } else {
            const commands = this.queued;
            this.queued = [];
            resp = JSON.stringify({ data: { accepted: frames.length, assigned: true, commands } });
            if (commands.length) this.host.log(`server: delivering ${commands.length} remote command(s): ${commands.map((c) => c.type).join(", ")}`, "info");
          }
        }
      }
    }
    this.posts++;
    this.lastBody = this.http.body;
    this.logUpload(`${methodName} ${url}`, frames, status, resp, "server: schema ✓");
    finish(status, resp);
  }

  /** server "forward": make the request for real, through the dev server, and hand back its answer */
  private async forward(methodName: string, url: string, path: string, finish: (status: number, body: string, contentType?: string, delay?: number) => void) {
    const session = this.http;
    const base = this.o.forwardUrl.trim().replace(/\/+$/, "");
    const target = base ? `${base}${path}${url.match(/\?[^#]*/)?.[0] ?? ""}` : url;
    const headers: Record<string, string> = {};
    for (const h of session.userdata.split("\\r\\n")) {
      const i = h.indexOf(":");
      if (i > 0) headers[h.slice(0, i).trim()] = h.slice(i + 1).trim();
    }
    if (session.content) headers["Content-Type"] = session.content;
    if (session.accept) headers["Accept"] = session.accept;
    let r: ForwardResult;
    try {
      const res = await fetch("/api/native/http", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: target, method: methodName, headers, body: session.body }),
      });
      r = (await res.json()) as ForwardResult;
      if (!res.ok && r.ok === undefined) r = { ok: false, error: "network", detail: `LearnIOT answered HTTP ${res.status}` };
    } catch {
      r = { ok: false, error: "network", detail: "LearnIOT dev server not reachable" };
    }
    if (this.http !== session || this.state !== "on") return; // HTTPTERM, reset or power-off while waiting
    this.posts++;
    this.lastBody = session.body;
    const label = `${methodName} ${url}${base ? ` ⇒ ${target}` : ""}`;
    if (!r.ok) {
      // A76XX HTTP error codes: 705 timeout, 713 DNS failed, 714 connect failed, 715 TLS handshake failed
      const code = r.error === "timeout" ? 705 : r.error === "dns" ? 713 : r.error === "tls" ? 715 : 714;
      const why: Record<string, string> = {
        refused: "connection refused — is your server running?",
        timeout: "no answer within 30 s",
        dns: "host name not found",
        tls: "TLS handshake failed",
      };
      this.host.log(`${label} → ${why[r.error ?? ""] ?? "network error"} (${r.detail ?? r.error}) → +HTTPACTION ${code}`, "err");
      return finish(code, "", undefined, 20);
    }
    const status = r.status ?? 0;
    const body = r.body ?? "";
    this.logUpload(label, framesOf(session.body), status, body, "your server accepted it", r.ms);
    finish(status, body, r.contentType || "application/json", 20);
  }

  private logUpload(label: string, frames: Record<string, unknown>[], status: number, resp: string, okPrefix: string, ms?: number) {
    const newest = frames.length ? frames[frames.length - 1] : null;
    this.host.log(
      `${label} · ${this.lastBody.length} B · ${frames.length || "?"} frame(s) → ${status}${ms !== undefined ? ` (${ms} ms)` : ""}${status >= 400 ? ` ${resp.slice(0, 200)}` : ""}${newest ? ` · ${preview(newest)}${batchEvents(frames)}` : ""}`,
      status < 300 ? "tx" : "err",
    );
    if (newest && status < 300) {
      const c = coverage(newest);
      const groups = new Map<string, number>();
      for (const n of c.nulls) {
        const g = n.split(".")[0];
        groups.set(g, (groups.get(g) ?? 0) + 1);
      }
      this.host.log(`${okPrefix} · ${c.known}/${c.total} fields known${c.nulls.length ? ` · null: ${[...groups].map(([g, k]) => `${g} ${k}`).join(", ")}` : ""}`, "info");
    }
  }
}

/** Driving events raised in any frame of an upload batch, e.g. " · events in batch: harshBraking ×2/3" */
function batchEvents(frames: Record<string, unknown>[]): string {
  const counts = new Map<string, number>();
  for (const f of frames) {
    const ev = (f?.drivingEvents ?? {}) as Record<string, unknown>;
    for (const [k, v] of Object.entries(ev)) if (v === true) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  if (!counts.size) return "";
  return ` · events in batch: ${[...counts].map(([k, n]) => `${k} ×${n}/${frames.length}`).join(", ")}`;
}

/** One-line summary of a telemetry frame for the device log */
export function preview(f: Record<string, unknown>): string {
  const g = (path: string): unknown => path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), f);
  const n = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v.toFixed(d) : "—");
  const parts = [
    String(g("deviceId") ?? "?"),
    String(g("timestamp") ?? ""),
    `${n(g("location.latitude"), 5)},${n(g("location.longitude"), 5)} (${g("location.gpsFix") ? `${n(g("location.satellites"))} sats` : "no fix"})`,
    `${n(g("vehicle.speed"))} km/h`,
    `${n(g("vehicle.rpm"))} rpm`,
    `ign ${g("vehicle.ignition") ? "on" : "off"}`,
    `fuel ${n(g("fuel.levelPercentage"))}%`,
    `${n(g("electrical.batteryVoltage"), 1)} V`,
    `${g("connectivity.networkType") ?? ""} ${n(g("connectivity.signalStrengthDbm"))} dBm`,
  ];
  const ev = g("drivingEvents") as Record<string, unknown> | undefined;
  const flags = ev ? Object.entries(ev).filter(([, v]) => v === true).map(([k]) => k) : [];
  void flags;
  const dtc = g("diagnostics.activeDtcs");
  if (Array.isArray(dtc) && dtc.length) parts.push(`DTC ${dtc.join(",")}`);
  return parts.filter(Boolean).join(" · ");
}

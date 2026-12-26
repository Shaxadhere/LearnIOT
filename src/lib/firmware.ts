/**
 * Firmware = what is stored in a board's flash. Each board keeps the sketch that was last uploaded
 * (separate from the editor), so editing code does nothing until you Upload — just like real hardware.
 * This module estimates build sizes the way the Arduino IDE reports them and scripts the
 * esptool / avrdude / UF2 upload logs for each board family.
 */
import { getDef } from "@/parts/registry";
import type { BoardInfo, FirmwareInfo, PartDef, Project } from "./types";

// ----------------------------------------------------------------- sizes
interface Lib {
  re: RegExp;
  avr: [number, number];
  mcu32: [number, number];
}
const LIBS: Lib[] = [
  { re: /\bSerial\d?\s*\.\s*(print|write|begin)/, avr: [1480, 184], mcu32: [1800, 380] },
  { re: /\b(float|double)\b/, avr: [1350, 0], mcu32: [0, 0] },
  { re: /\bString\b/, avr: [1580, 16], mcu32: [2600, 0] },
  { re: /<Wire\.h>|\bWire\./, avr: [1990, 213], mcu32: [7900, 320] },
  { re: /<(ESP32)?Servo\.h>/, avr: [870, 47], mcu32: [5600, 96] },
  { re: /<DHT\.h>/, avr: [1790, 18], mcu32: [3100, 24] },
  { re: /<Adafruit_NeoPixel\.h>/, avr: [2240, 28], mcu32: [8900, 52] },
  { re: /<LiquidCrystal_I2C\.h>/, avr: [2610, 39], mcu32: [4900, 64] },
  { re: /<Adafruit_SSD1306\.h>/, avr: [10850, 58], mcu32: [21800, 124] },
  { re: /<Adafruit_GFX\.h>/, avr: [3220, 30], mcu32: [6200, 40] },
  { re: /<Adafruit_MPU6050\.h>/, avr: [6100, 92], mcu32: [12400, 180] },
  { re: /<Adafruit_BMP280\.h>/, avr: [4150, 64], mcu32: [9100, 96] },
  { re: /<OneWire\.h>/, avr: [1480, 21], mcu32: [3600, 40] },
  { re: /<DallasTemperature\.h>/, avr: [2140, 30], mcu32: [4300, 48] },
  { re: /<TM1637Display\.h>/, avr: [1520, 14], mcu32: [3000, 24] },
  { re: /<Stepper\.h>/, avr: [900, 28], mcu32: [2500, 40] },
  { re: /<TinyGPS(\+\+|Plus)\.h>/, avr: [5560, 220], mcu32: [9200, 260] },
  { re: /<SoftwareSerial\.h>/, avr: [2310, 115], mcu32: [6000, 300] },
  { re: /<Keypad\.h>/, avr: [1850, 64], mcu32: [4100, 96] },
  { re: /<EEPROM\.h>/, avr: [310, 0], mcu32: [2100, 16] },
  { re: /<WiFi\.h>|<ESP8266WiFi\.h>/, avr: [0, 0], mcu32: [548000, 17800] },
  { re: /<HTTPClient\.h>|<ESP8266HTTPClient\.h>/, avr: [0, 0], mcu32: [96000, 1500] },
  { re: /<PubSubClient\.h>/, avr: [5800, 330], mcu32: [6200, 560] },
  { re: /<Preferences\.h>/, avr: [0, 0], mcu32: [9200, 80] },
];

const LIMITS: Record<BoardInfo["family"], { flash: number; ram: number; base: [number, number]; perStmt: number }> = {
  avr: { flash: 32256, ram: 2048, base: [444, 9], perStmt: 14 },
  esp32: { flash: 1310720, ram: 327680, base: [236120, 21480], perStmt: 22 },
  esp8266: { flash: 1044464, ram: 81920, base: [262620, 27560], perStmt: 22 },
  rp2040: { flash: 2093056, ram: 262144, base: [54320, 9840], perStmt: 18 },
};

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export interface SizeReport {
  flash: number;
  ram: number;
  flashMax: number;
  ramMax: number;
}

/** Deterministic estimate of program/dynamic memory use, in the spirit of avr-size / esp32 size output */
export function estimateSize(code: string, info: BoardInfo, def?: PartDef): SizeReport {
  const lim = LIMITS[info.family];
  const flashMax = def?.type === "arduino-nano" ? 30720 : lim.flash;
  const noComments = code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const strings = [...noComments.matchAll(/"((?:[^"\\]|\\.)*)"/g)];
  const bare = noComments.replace(/"((?:[^"\\]|\\.)*)"/g, '""');
  let [flash, ram] = lim.base;
  const avr = info.family === "avr";
  for (const l of LIBS) {
    if (!l.re.test(noComments)) continue;
    const [f, r] = avr ? l.avr : l.mcu32;
    flash += info.family === "esp8266" && f > 400000 ? Math.round(f * 0.42) : f;
    ram += r;
  }
  const stmts = (bare.match(/;|\{/g) ?? []).length;
  flash += stmts * lim.perStmt;
  // string literals live in flash; on AVR they're also copied to RAM unless wrapped in F()
  for (const m of strings) {
    const len = m[1].replace(/\\./g, "x").length + 1;
    flash += len;
    const before = noComments.slice(Math.max(0, (m.index ?? 0) - 2), m.index);
    if (avr && !/F\($/.test(before)) ram += len;
  }
  // global variables (top-level declarations)
  let depth = 0;
  for (const line of bare.split("\n")) {
    if (depth === 0) {
      const m = line.match(/^\s*(?:static\s+|volatile\s+|const\s+)*(unsigned\s+long|unsigned\s+int|long|int|float|double|byte|char|bool|boolean|uint8_t|uint16_t|uint32_t|int16_t|int32_t|String|Servo|DHT)\b[\s*]+(\w+)\s*((?:\[\s*\w*\s*\])*)/);
      if (m && !/\(/.test(line.split("=")[0])) {
        const ty = m[1].replace(/\s+/g, " ");
        const isConst = /\bconst\b/.test(line);
        const sz: Record<string, number> = {
          "unsigned long": 4,
          long: 4,
          int: avr ? 2 : 4,
          "unsigned int": avr ? 2 : 4,
          float: 4,
          double: avr ? 4 : 8,
          byte: 1,
          char: 1,
          bool: 1,
          boolean: 1,
          uint8_t: 1,
          uint16_t: 2,
          int16_t: 2,
          uint32_t: 4,
          int32_t: 4,
          String: 6,
          Servo: 3,
          DHT: 13,
        };
        const dims = [...m[3].matchAll(/\[\s*(\d*)\s*\]/g)].map((d) => Number(d[1]) || 8);
        const count = dims.reduce((a, b) => a * b, 1);
        if (!(isConst && avr && !dims.length)) ram += (sz[ty] ?? 4) * count;
      }
    }
    for (const c of line) {
      if (c === "{") depth++;
      else if (c === "}") depth--;
    }
  }
  flash += hash(code) % 97;
  flash = Math.round(flash + (info.family === "avr" ? 0 : (flash % 7) * 16));
  return { flash, ram, flashMax, ramMax: lim.ram };
}

export function sizeLines(s: SizeReport, family: BoardInfo["family"]): string[] {
  const pf = Math.floor((s.flash / s.flashMax) * 100);
  const pr = Math.floor((s.ram / s.ramMax) * 100);
  const out = [
    `Sketch uses ${s.flash} bytes (${pf}%) of program storage space. Maximum is ${s.flashMax} bytes.`,
    `Global variables use ${s.ram} bytes (${pr}%) of dynamic memory, leaving ${s.ramMax - s.ram} bytes for local variables. Maximum is ${s.ramMax} bytes.`,
  ];
  if (family === "avr" && pr >= 75) out.push("Low memory available, stability problems may occur.");
  return out;
}

// --------------------------------------------------------------- helpers
export function firmwareFor(code: string, def: PartDef, factory = false): FirmwareInfo {
  const s = estimateSize(code, def.board!, def);
  return { code, uploadedAt: factory ? 0 : Date.now(), bytes: s.flash, ram: s.ram, factory };
}

/** Make sure every board in a project has firmware installed (old projects / examples: the editor code counts as installed). */
export function ensureFirmware(p: Project): Project {
  const fw = { ...(p.firmware ?? {}) };
  let changed = !p.firmware;
  for (const part of p.parts) {
    const def = getDef(part.type);
    if (!def?.board || fw[part.id]) continue;
    const code = p.code[part.id] ?? def.board.defaultSketch;
    fw[part.id] = firmwareFor(code, def, code === def.board.defaultSketch);
    changed = true;
  }
  for (const id of Object.keys(fw)) {
    if (!p.parts.some((x) => x.id === id)) {
      delete fw[id];
      changed = true;
    }
  }
  return changed ? { ...p, firmware: fw } : p;
}

export function portName(def: PartDef) {
  const plat = typeof navigator !== "undefined" ? navigator.platform.toLowerCase() : "";
  const fam = def.board!.family;
  const chip = def.type === "arduino-uno" ? "acm" : fam === "rp2040" ? "acm" : def.type === "esp32-devkit-v1" ? "cp210x" : "ch340";
  if (plat.includes("win")) return def.type === "arduino-uno" ? "COM4" : "COM3";
  if (plat.includes("mac"))
    return chip === "acm" ? "/dev/cu.usbmodem14101" : chip === "cp210x" ? "/dev/cu.usbserial-0001" : "/dev/cu.wchusbserial14110";
  return chip === "acm" ? "/dev/ttyACM0" : "/dev/ttyUSB0";
}

// ---------------------------------------------------------- upload script
export interface Step {
  text?: string;
  /** replace the previous line instead of appending (progress bars) */
  replace?: boolean;
  kind?: "out" | "err" | "ok" | "hint";
  delay: number;
  progress?: number;
}

const hex = (n: number, w = 8) => "0x" + n.toString(16).padStart(w, "0");
const bar = (p: number) => "#".repeat(Math.round(p / 2)).padEnd(50, " ");

function mac(id: string) {
  const h = hash(id);
  return `24:0a:c4:${((h >> 16) & 255).toString(16).padStart(2, "0")}:${((h >> 8) & 255).toString(16).padStart(2, "0")}:${(h & 255).toString(16).padStart(2, "0")}`;
}

export function uploadSteps(def: PartDef, boardId: string, size: SizeReport, failure: string | null): Step[] {
  const info = def.board!;
  const port = portName(def);
  const steps: Step[] = [];
  const say = (text: string, delay = 40, kind: Step["kind"] = "out", progress?: number) => steps.push({ text, delay, kind, progress });

  if (info.family === "avr") {
    const bytes = size.flash;
    say(`Uploading to ${def.name} on ${port} (Optiboot, 115200 baud)…`, 200, "out", 0);
    if (failure === "rx") {
      for (let i = 1; i <= 10; i++) {
        say("avrdude: stk500_recv(): programmer is not responding", 650, "err", i * 9);
        say(`avrdude: stk500_getsync() attempt ${i} of 10: not in sync: resp=0x00`, 40, "err");
      }
      say("Failed uploading: uploading error: exit status 1", 100, "err", 100);
      return steps;
    }
    say("avrdude: AVR device initialized and ready to accept instructions", 450, "out", 5);
    say(`Reading | ${bar(100)} | 100% 0.00s`, 80);
    say("avrdude: Device signature = 0x1e950f (probably m328p)", 80, "out", 8);
    say('avrdude: reading input file "sketch.ino.hex"', 60);
    say(`avrdude: writing flash (${bytes} bytes):`, 60);
    say(`Writing | ${bar(0)} | 0% 0.00s`, 60);
    const wt = bytes / 5800;
    for (let p = 10; p <= 100; p += 10) steps.push({ text: `Writing | ${bar(p)} | ${p}% ${(wt * (p / 100)).toFixed(2)}s`, replace: true, delay: (wt * 1000) / 10, progress: 8 + p * 0.6 });
    say(`avrdude: ${bytes} bytes of flash written`, 80, "out", 70);
    say("avrdude: verifying flash memory against sketch.ino.hex:", 60);
    say(`Reading | ${bar(0)} | 0% 0.00s`, 60);
    const rt = bytes / 7600;
    for (let p = 10; p <= 100; p += 10) steps.push({ text: `Reading | ${bar(p)} | ${p}% ${(rt * (p / 100)).toFixed(2)}s`, replace: true, delay: (rt * 1000) / 10, progress: 70 + p * 0.28 });
    say(`avrdude: ${bytes} bytes of flash verified`, 80);
    say("avrdude done.  Thank you.", 60, "ok", 100);
    return steps;
  }

  if (info.family === "rp2040") {
    const uf2 = Math.ceil(size.flash / 256) * 512;
    say(`Resetting ${port}`, 300, "out", 5);
    say(`Converting to uf2, output size: ${uf2}, start address: 0x2000`, 500, "out", 20);
    say("Scanning for RP2040 devices", 700, "out", 35);
    say("Flashing /Volumes/RPI-RP2 (RPI-RP2)", 300, "out", 45);
    const t = uf2 / 400000;
    for (let p = 10; p <= 100; p += 15) steps.push({ delay: (t * 1000) / 7, progress: 45 + p * 0.5 });
    say(`Wrote ${uf2} bytes to /Volumes/RPI-RP2/NEW.UF2`, 200, "ok", 100);
    return steps;
  }

  // ESP32 / ESP8266 – esptool
  const is32 = info.family === "esp32";
  say(is32 ? "esptool.py v4.5.1" : "esptool.py v3.0", 120, "out", 1);
  say(`Serial port ${port}`, 80);
  say("Connecting...", 300, "out", 3);
  if (failure === "strap12" || failure === "strap15") {
    for (let i = 0; i < 7; i++) steps.push({ text: `Connecting${".".repeat(4 + i * 3)}${"_____".repeat(i)}`, replace: true, delay: 600, kind: "out", progress: 3 + i * 4 });
    say("", 50);
    say(
      failure === "strap12"
        ? "A fatal error occurred: MD5 of file does not match data in flash!"
        : `A fatal error occurred: Failed to connect to ${is32 ? "ESP32" : "ESP8266"}: Timed out waiting for packet header`,
      200,
      "err",
      100,
    );
    say("Failed uploading: uploading error: exit status 2", 60, "err");
    return steps;
  }
  steps.push({ text: "Connecting.....", replace: true, delay: 500, progress: 6 });
  if (is32) {
    say("Chip is ESP32-D0WDQ6 (revision v1.0)", 120, "out", 8);
    say("Features: WiFi, BT, Dual Core, 240MHz, VRef calibration in efuse, Coding Scheme None", 40);
    say("Crystal is 40MHz", 40);
  } else {
    say("Chip is ESP8266EX", 120, "out", 8);
    say("Features: WiFi", 40);
    say("Crystal is 26MHz", 40);
  }
  say(`MAC: ${mac(boardId)}`, 40);
  say("Uploading stub...", 200, "out", 10);
  say("Running stub...", 250);
  say("Stub running...", 150, "out", 12);
  say(`Changing baud rate to ${is32 ? 921600 : 460800}`, 80);
  say("Changed.", 200, "out", 14);
  say("Configuring flash size...", 200, "out", 16);
  const app = size.flash;
  const kbit = is32 ? 860 : 410;
  const region = (addr: number, raw: number, comp: number, p0: number, p1: number, chunks: number) => {
    say(`Compressed ${raw} bytes to ${comp}...`, 80);
    const secs = (comp * 8) / (kbit * 1000);
    for (let i = 1; i <= chunks; i++) {
      const pc = Math.round((i / chunks) * 100);
      say(`Writing at ${hex(addr + Math.round((raw * (i - 1)) / chunks))}... (${pc} %)`, (secs * 1000) / chunks, "out", p0 + ((p1 - p0) * i) / chunks);
    }
    say(`Wrote ${raw} bytes (${comp} compressed) at ${hex(addr)} in ${secs.toFixed(1)} seconds (effective ${((raw * 8) / 1000 / Math.max(secs, 0.05)).toFixed(1)} kbit/s)...`, 60);
    say("Hash of data verified.", 120);
  };
  if (is32) {
    const end = 0x10000 + Math.ceil(app / 4096) * 4096 - 1;
    say("Flash will be erased from 0x00001000 to 0x00005fff...", 60);
    say("Flash will be erased from 0x00008000 to 0x00008fff...", 40);
    say("Flash will be erased from 0x0000e000 to 0x0000ffff...", 40);
    say(`Flash will be erased from 0x00010000 to ${hex(end)}...`, 60, "out", 20);
    region(0x1000, 17568, 12204, 20, 26, 1);
    region(0x8000, 3072, 146, 26, 28, 1);
    region(0xe000, 8192, 47, 28, 30, 1);
    region(0x10000, app, Math.round(app * 0.56), 30, 98, Math.max(4, Math.min(20, Math.round(app / 18000))));
  } else {
    say("Auto-detected Flash size: 4MB", 80, "out", 18);
    region(0x0, app, Math.round(app * 0.73), 20, 98, Math.max(4, Math.min(18, Math.round(app / 18000))));
  }
  say("", 40);
  say("Leaving...", 120, "out", 99);
  say("Hard resetting via RTS pin...", 160, "ok", 100);
  return steps;
}

export function compileErrorLines(errors: { line: number; col: number; message: string }[]): string[] {
  const out = errors.slice(0, 12).map((e) => `sketch.ino:${e.line}:${e.col + 1}: error: ${e.message}`);
  out.push("exit status 1", "", `Compilation error: ${errors[0]?.message ?? "unknown error"}`);
  return out;
}

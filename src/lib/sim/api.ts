/* eslint-disable @typescript-eslint/no-explicit-any */
import type { PartDef } from "@/lib/types";
import type { BoardRuntime } from "./board";
import { UARTPort } from "./board";
import { cprintf, printValue } from "./format";
import { glyph } from "./font5x7";

let stringExt = false;
function installStringExtensions() {
  if (stringExt) return;
  stringExt = true;
  const P = String.prototype as any;
  const def = (name: string, fn: (...a: any[]) => any) => {
    if (!(name in P)) Object.defineProperty(P, name, { value: fn, enumerable: false, configurable: true, writable: true });
  };
  def("toInt", function (this: string) {
    return parseInt(this, 10) || 0;
  });
  def("toFloat", function (this: string) {
    return parseFloat(this) || 0;
  });
  def("toDouble", function (this: string) {
    return parseFloat(this) || 0;
  });
  def("equals", function (this: string, s: unknown) {
    return String(this) === String(s);
  });
  def("equalsIgnoreCase", function (this: string, s: unknown) {
    return String(this).toLowerCase() === String(s).toLowerCase();
  });
  def("c_str", function (this: string) {
    return String(this);
  });
  def("compareTo", function (this: string, s: unknown) {
    return String(this) < String(s) ? -1 : String(this) > String(s) ? 1 : 0;
  });
  def("reserve", () => true);
  def("__remove", function (this: string, i: number, n?: number) {
    return n === undefined ? this.slice(0, i) : this.slice(0, i) + this.slice(i + n);
  });
  def("__setCharAt", function (this: string, i: number, c: unknown) {
    const ch = typeof c === "number" ? String.fromCharCode(c) : String(c).charAt(0);
    return this.slice(0, i) + ch + this.slice(i + 1);
  });
  def("isEmpty", function (this: string) {
    return this.length === 0;
  });
}

const hex2 = (n: number) => n.toString(16).toUpperCase().padStart(2, "0");

export function buildApi(rt: BoardRuntime | null, def: PartDef, gen: number) {
  installStringExtensions();
  const info = def.board!;
  const fam = info.family;
  const api: Record<string, any> = {};
  const classes: string[] = [];
  const cls = (name: string, C: any) => {
    api[name] = C;
    classes.push(name);
  };
  const R = () => {
    if (!rt) throw new Error("board not running");
    return rt;
  };
  const check = () => R().check(gen);
  const live = () => !!rt && rt.live(gen);
  const now = () => (rt ? rt.millisRaw() : 0);
  const blog = (msg: string, dir: "tx" | "rx" | "info" | "warn" | "err" | "evt" = "info") => rt?.ctx.log(msg, dir);

  const MODE = { INPUT: 0, OUTPUT: 1, INPUT_PULLUP: 2, INPUT_PULLDOWN: 3, OUTPUT_OPEN_DRAIN: 4 };
  const isEsp = fam === "esp32" || fam === "esp8266";

  // ------------------------------------------------------------ constants
  Object.assign(api, {
    HIGH: 1,
    LOW: 0,
    INPUT: MODE.INPUT,
    OUTPUT: MODE.OUTPUT,
    INPUT_PULLUP: MODE.INPUT_PULLUP,
    CHANGE: 1,
    FALLING: 2,
    RISING: 3,
    LED_BUILTIN: info.ledBuiltin,
    DEC: 10,
    HEX: 16,
    OCT: 8,
    BIN: 2,
    PI: Math.PI,
    HALF_PI: Math.PI / 2,
    TWO_PI: Math.PI * 2,
    DEG_TO_RAD: Math.PI / 180,
    RAD_TO_DEG: 180 / Math.PI,
    EULER: Math.E,
    LSBFIRST: 0,
    MSBFIRST: 1,
    SERIAL_8N1: 0x800001c,
    SERIAL_8E1: 0x800001e,
    NOT_AN_INTERRUPT: -1,
    DHT11: 11,
    DHT12: 12,
    DHT21: 21,
    DHT22: 22,
    AM2301: 21,
    NEO_RGB: 0x06,
    NEO_RBG: 0x09,
    NEO_GRB: 0x52,
    NEO_GBR: 0xa1,
    NEO_BRG: 0x58,
    NEO_BGR: 0xa4,
    NEO_KHZ800: 0,
    NEO_KHZ400: 0x100,
    SSD1306_SWITCHCAPVCC: 2,
    SSD1306_EXTERNALVCC: 1,
    SSD1306_WHITE: 1,
    SSD1306_BLACK: 0,
    SSD1306_INVERSE: 2,
    WHITE: 1,
    BLACK: 0,
    INVERSE: 2,
    MPU6050_RANGE_2_G: 0,
    MPU6050_RANGE_4_G: 1,
    MPU6050_RANGE_8_G: 2,
    MPU6050_RANGE_16_G: 3,
    MPU6050_RANGE_250_DEG: 0,
    MPU6050_RANGE_500_DEG: 1,
    MPU6050_RANGE_1000_DEG: 2,
    MPU6050_RANGE_2000_DEG: 3,
    MPU6050_BAND_260_HZ: 0,
    MPU6050_BAND_184_HZ: 1,
    MPU6050_BAND_94_HZ: 2,
    MPU6050_BAND_44_HZ: 3,
    MPU6050_BAND_21_HZ: 4,
    MPU6050_BAND_10_HZ: 5,
    MPU6050_BAND_5_HZ: 6,
    BMP280_ADDRESS: 0x77,
    BMP280_ADDRESS_ALT: 0x76,
    BMP280_CHIPID: 0x58,
    DEVICE_DISCONNECTED_C: -127,
    DEVICE_DISCONNECTED_F: -196.6,
    SEG_A: 0x01,
    SEG_B: 0x02,
    SEG_C: 0x04,
    SEG_D: 0x08,
    SEG_E: 0x10,
    SEG_F: 0x20,
    SEG_G: 0x40,
    SEG_DP: 0x80,
    ...info.constants,
  });
  if (fam !== "avr") {
    api.INPUT_PULLDOWN = MODE.INPUT_PULLDOWN;
    api.OUTPUT_OPEN_DRAIN = MODE.OUTPUT_OPEN_DRAIN;
    api.ONLOW = 4;
    api.ONHIGH = 5;
  }
  if (fam === "avr") {
    api.DEFAULT = 1;
    api.INTERNAL = 3;
    api.EXTERNAL = 0;
  }

  // ------------------------------------------------------- integer types
  const i16 = (v: any) => (Math.trunc(+v || 0) << 16) >> 16;
  const u16 = (v: any) => Math.trunc(+v || 0) & 0xffff;
  const i32 = (v: any) => Math.trunc(+v || 0) | 0;
  const u32 = (v: any) => Math.trunc(+v || 0) >>> 0;
  const u8 = (v: any) => Math.trunc(+v || 0) & 0xff;
  const i8 = (v: any) => (Math.trunc(+v || 0) << 24) >> 24;
  const toNum = (v: any) => (typeof v === "string" && v.length === 1 ? v.charCodeAt(0) : v);
  const chr = (v: any) => (typeof v === "number" ? String.fromCharCode(u8(v)) : String(v ?? "").charAt(0));
  Object.assign(api, {
    __i16: (v: any) => i16(toNum(v)),
    __u16: (v: any) => u16(toNum(v)),
    __i32: (v: any) => i32(toNum(v)),
    __u32: (v: any) => u32(toNum(v)),
    __u8: (v: any) => u8(toNum(v)),
    __i8: (v: any) => i8(toNum(v)),
    __char: chr,
    __bool: (v: any) => !!v,
    __ceq: (a: any, c: string) => (typeof a === "number" ? a === c.charCodeAt(0) : a == c),
    __arr: (dims: number[], fill: any): any => {
      const [d, ...rest] = dims;
      return Array.from({ length: Number(d) || 0 }, () => (rest.length ? api.__arr(rest, fill) : fill));
    },
    __arrOf: (dims: number[], make: () => any): any => {
      const [d, ...rest] = dims;
      return Array.from({ length: Number(d) || 0 }, () => (rest.length ? api.__arrOf(rest, make) : make()));
    },
    __pad: (arr: any[], n: number, fill: any) => {
      while (arr.length < n) arr.push(fill);
      return arr;
    },
    __agg: (obj: any, vals: any[]) => {
      const f = obj.constructor.__f || [];
      vals.forEach((v, i) => f[i] && (obj[f[i]] = v));
      return obj;
    },
    __structArr: (C: any, rows: any[][]) => rows.map((r) => api.__agg(new C(), r)),
    __sizeof: (x: any) => {
      if (Array.isArray(x)) return x.length * (typeof x[0] === "number" ? (info.intBits === 16 ? 2 : 4) : 1);
      if (typeof x === "string") return x.length + 1;
      if (typeof x === "function" && x.__size) return x.__size;
      return 4;
    },
    __bitWrite: (x: number, n: number, b: any) => (b ? x | (1 << n) : x & ~(1 << n)),
    __bitSet: (x: number, n: number) => x | (1 << n),
    __bitClear: (x: number, n: number) => x & ~(1 << n),
    __sprintf: (fmt: string, ...args: any[]) => cprintf(fmt, args),
    __dtostrf: (v: number, width: number, prec: number) => (Number(v) || 0).toFixed(prec).padStart(width),
    __itoa: (v: number, base: number) => Math.trunc(v).toString(base),
    __strcpy: (s: any) => String(s),
    __idiv: (a: number, b: number) => {
      if (b === 0) {
        if (fam === "esp32") throw new Error("IntegerDivideByZero: integer division by zero");
        return fam === "avr" ? -1 : 0;
      }
      return Math.trunc(a / b);
    },
  });
  const intFn: any = (v: any) => (info.intBits === 16 ? i16(toNum(v)) : i32(toNum(v)));
  intFn.__size = info.intBits / 8;
  const longFn: any = (v: any) => i32(toNum(v));
  longFn.__size = 4;
  const floatFn: any = (v: any) => Number(v) || 0;
  floatFn.__size = 4;
  const byteFn: any = (v: any) => u8(toNum(v));
  byteFn.__size = 1;
  const charFn: any = chr;
  charFn.__size = 1;
  const wordFn: any = (v: any, l?: number) => (l === undefined ? u16(toNum(v)) : ((v & 0xff) << 8) | (l & 0xff));
  wordFn.__size = 2;
  Object.assign(api, { int: intFn, long: longFn, float: floatFn, double: floatFn, byte: byteFn, char: charFn, word: wordFn, boolean: (v: any) => !!v, bool: (v: any) => !!v, uint8_t: byteFn });

  // String class
  const AString: any = function (v?: any, arg?: number) {
    if (v === undefined || v === null) return "";
    if (typeof v === "number") {
      if (arg === 16) return (v >>> 0).toString(16);
      if (arg === 2) return (v >>> 0).toString(2);
      if (arg === 8) return (v >>> 0).toString(8);
      return printValue(v, arg === 10 ? undefined : arg);
    }
    if (typeof v === "boolean") return v ? "1" : "0";
    return String(v);
  };
  api.String = AString;
  api.F = (s: string) => s;
  api.PSTR = (s: string) => s;

  // ---------------------------------------------------------------- math
  const cRound = (x: number) => Math.sign(x) * Math.round(Math.abs(x));
  Object.assign(api, {
    abs: (x: number) => Math.abs(x),
    fabs: (x: number) => Math.abs(x),
    min: (a: number, b: number) => (a < b ? a : b),
    max: (a: number, b: number) => (a > b ? a : b),
    fmin: Math.min,
    fmax: Math.max,
    constrain: (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x),
    map: (x: number, a: number, b: number, c: number, d: number) => {
      const L = Math.trunc;
      if (L(b) === L(a)) return L(c);
      return L(((L(x) - L(a)) * (L(d) - L(c))) / (L(b) - L(a))) + L(c);
    },
    pow: Math.pow,
    sqrt: Math.sqrt,
    cbrt: Math.cbrt,
    sq: (x: number) => x * x,
    sin: Math.sin,
    cos: Math.cos,
    tan: Math.tan,
    asin: Math.asin,
    acos: Math.acos,
    atan: Math.atan,
    atan2: Math.atan2,
    exp: Math.exp,
    log: Math.log,
    log10: Math.log10,
    floor: Math.floor,
    ceil: Math.ceil,
    round: cRound,
    lround: cRound,
    trunc: Math.trunc,
    fmod: (a: number, b: number) => a % b,
    hypot: Math.hypot,
    isnan: (x: number) => Number.isNaN(x),
    isinf: (x: number) => !Number.isFinite(x) && !Number.isNaN(x),
    radians: (d: number) => (d * Math.PI) / 180,
    degrees: (r: number) => (r * 180) / Math.PI,
    random: (a: number, b?: number) => {
      if (b === undefined) return a > 0 ? Math.floor(Math.random() * a) : 0;
      return b > a ? a + Math.floor(Math.random() * (b - a)) : a;
    },
    randomSeed: () => {},
    bit: (n: number) => 1 << n,
    bitRead: (x: number, n: number) => (x >> n) & 1,
    bitWrite: (x: number, n: number, b: any) => (b ? x | (1 << n) : x & ~(1 << n)),
    bitSet: (x: number, n: number) => x | (1 << n),
    bitClear: (x: number, n: number) => x & ~(1 << n),
    highByte: (x: number) => (x >> 8) & 0xff,
    lowByte: (x: number) => x & 0xff,
    makeWord: (h: number, l: number) => ((h & 0xff) << 8) | (l & 0xff),
    strlen: (s: any) => String(s).length,
    strcmp: (a: any, b: any) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0),
    strncmp: (a: any, b: any, n: number) => api.strcmp(String(a).slice(0, n), String(b).slice(0, n)),
    strstr: (a: any, b: any) => (String(a).includes(String(b)) ? String(a).slice(String(a).indexOf(String(b))) : null),
    atoi: (s: any) => parseInt(String(s), 10) || 0,
    atol: (s: any) => parseInt(String(s), 10) || 0,
    atof: (s: any) => parseFloat(String(s)) || 0,
    isDigit: (c: any) => /[0-9]/.test(chr(c)),
    isAlpha: (c: any) => /[A-Za-z]/.test(chr(c)),
    isAlphaNumeric: (c: any) => /[A-Za-z0-9]/.test(chr(c)),
    isSpace: (c: any) => /\s/.test(chr(c)),
    isWhitespace: (c: any) => /[ \t]/.test(chr(c)),
    isUpperCase: (c: any) => /[A-Z]/.test(chr(c)),
    isLowerCase: (c: any) => /[a-z]/.test(chr(c)),
    isPunct: (c: any) => /[!-/:-@[-`{-~]/.test(chr(c)),
    isHexadecimalDigit: (c: any) => /[0-9a-fA-F]/.test(chr(c)),
    isPrintable: (c: any) => /[ -~]/.test(chr(c)),
    toUpperCase: (c: any) => chr(c).toUpperCase(),
    toLowerCase: (c: any) => chr(c).toLowerCase(),
  });

  // ---------------------------------------------------------------- timing
  Object.assign(api, {
    millis: () => Math.floor(now()) >>> 0,
    micros: () => Math.floor(now() * 1000) >>> 0,
    delay: async (ms: number) => {
      check();
      const t = Math.max(0, Number(ms) || 0);
      await R().sleep(t);
      check();
      R().markYield();
    },
    delayMicroseconds: async (us: number) => {
      check();
      if (us >= 2000) {
        await R().sleep(us / 1000);
        R().markYield();
      } else {
        const y = R().y(gen);
        if (y) await y;
      }
    },
    __yield: async () => {
      await R().sleep(0);
      check();
    },
    __y: () => R().y(gen),
    interrupts: () => {},
    noInterrupts: () => {},
  });

  // ---------------------------------------------------------------- GPIO
  const pinOk = (pin: any, fn: string): number | null => {
    const r = R();
    const p = Math.trunc(Number(pin));
    if (!Number.isFinite(p) || !r.exists(p)) {
      if (fam === "esp32" && r.serial.begun) r.serialOut(`[E][esp32-hal-gpio.c:102] __${fn}(): GPIO ${pin} is not valid\r\n`, r.serial.baud);
      r.hint(`badpin-${pin}`, `${fn}(${pin}, …): pin ${pin} does not exist on the ${def.name}.`, "error");
      return null;
    }
    return p;
  };
  const clearSpecial = (st: any) => {
    delete st.duty;
    delete st.tone;
    delete st.servoUs;
    delete st.dac;
  };
  api.pinMode = (pin: number, mode: number) => {
    const p = pinOk(pin, "pinMode");
    if (p === null) return;
    const r = R();
    const st = r.state(p);
    const prev = st.mode;
    clearSpecial(st);
    if (mode === MODE.OUTPUT) {
      if (r.pinHasCap(p, "input-only")) {
        if (r.serial.begun) r.serialOut(`[E][esp32-hal-gpio.c:130] __pinMode(): GPIO ${p} can only be used as input mode\r\n`, r.serial.baud);
        r.hint(`inonly-${p}`, `GPIO${p} is input-only on the ESP32 (GPIO34–39 have no output driver). It cannot drive LEDs or outputs.`, "error");
        st.mode = "in";
      } else {
        st.mode = "out";
        if (fam === "avr" && prev === "pullup") st.level = 1;
      }
    } else if (mode === MODE.INPUT_PULLUP) {
      if (fam === "esp32" && p >= 34 && p <= 39) {
        r.hint(`nopull-${p}`, `GPIO${p} has no internal pull-up/pull-down on the ESP32. INPUT_PULLUP is ignored — add an external resistor.`, "warn");
        st.mode = "in";
      } else st.mode = "pullup";
    } else if (mode === MODE.INPUT_PULLDOWN) {
      if (fam === "esp32" && p >= 34 && p <= 39) {
        r.hint(`nopull-${p}`, `GPIO${p} has no internal pull-down on the ESP32 — add an external resistor.`, "warn");
        st.mode = "in";
      } else st.mode = "pulldown";
    } else if (mode === MODE.OUTPUT_OPEN_DRAIN) st.mode = "od";
    else st.mode = "in";
    r.changed();
  };
  api.digitalWrite = (pin: number, val: any) => {
    const p = pinOk(pin, "digitalWrite");
    if (p === null) return;
    const r = R();
    const st = r.state(p);
    const lvl = val ? 1 : 0;
    if (st.mode === "out" || st.mode === "od") {
      clearSpecial(st);
      st.level = lvl;
    } else if (fam === "avr") {
      st.mode = lvl ? "pullup" : "in";
      st.level = lvl;
      r.hint(`dw-in-${p}`, `digitalWrite(${r.pinName(p)}) on a pin that is not an OUTPUT only toggles its internal pull-up (ATmega behaviour). Did you forget pinMode(pin, OUTPUT)?`, "warn");
    } else {
      st.level = lvl;
      r.hint(`dw-in-${p}`, `digitalWrite(${r.pinName(p)}) has no effect: the pin is not configured as OUTPUT. Call pinMode(pin, OUTPUT) in setup().`, "warn");
      return;
    }
    r.changed();
  };
  api.digitalRead = (pin: number) => {
    const p = pinOk(pin, "digitalRead");
    if (p === null) return 0;
    return R().readLevel(p, true);
  };
  const adc2 = new Set([0, 2, 4, 12, 13, 14, 15, 25, 26, 27]);
  let floatAdc = 0.6;
  api.analogRead = (pin: number) => {
    const r = R();
    let p = Math.trunc(Number(pin));
    if (fam === "avr" && p >= 0 && p <= 7) p += 14;
    if (fam === "rp2040" && p >= 0 && p <= 3) p += 26;
    if (fam === "esp8266") p = 17;
    if (!r.pinHasCap(p, "adc")) {
      r.hint(`noadc-${p}`, `analogRead(${pin}): ${r.pinName(p)} is not an analog-capable pin on the ${def.name}.`, "error");
      return 0;
    }
    if (fam === "esp32" && r.wifiOn && adc2.has(p)) {
      r.hint(`adc2-${p}`, `analogRead(GPIO${p}) fails while Wi-Fi is on: ADC2 pins are used by the Wi-Fi radio. Use an ADC1 pin (GPIO32–39).`, "error");
      return 0;
    }
    const s = r.sigOfGpio(p);
    let v: number;
    if (!s || s.strength === 0 || Number.isNaN(s.v)) {
      floatAdc = Math.max(0, Math.min(r.info.adcRef, floatAdc + (Math.random() - 0.5) * 0.4));
      v = floatAdc;
      r.ctx.problem(`afloat-${p}`, `${r.pinName(p)} (analog) is floating — analogRead() returns random noise. Connect the sensor output.`, "warn");
    } else {
      r.ctx.problem(`afloat-${p}`, null);
      v = s.v;
      if (s.duty !== undefined && s.freq && s.duty > 0 && s.duty < 1 && s.strength >= 2) v = Math.random() < s.duty ? v : 0;
    }
    const maxCount = (1 << r.adcBits) - 1;
    const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) * 1.15;
    let frac: number;
    if (fam === "esp32") {
      const lo = 0.142;
      const hi = 3.13;
      let x = (v - lo) / (hi - lo);
      x = Math.max(0, Math.min(1, x));
      x = x + 0.016 * Math.sin(x * Math.PI);
      frac = x + (x > 0 && x < 1 ? gauss() * 0.0025 : 0);
    } else if (fam === "esp8266") frac = v / 3.3 + gauss() * 0.0015;
    else if (fam === "rp2040") frac = v / 3.3 + gauss() * 0.0009;
    else {
      frac = (v / r.adcRef) * (1024 / 1023) + gauss() * 0.0006;
      if (v > 5.5) r.hint("avr-ov", `More than 5.5 V on an analog pin — this would damage the ATmega328P.`, "error");
    }
    return Math.max(0, Math.min(maxCount, Math.round(frac * maxCount)));
  };
  if (fam === "esp32") {
    api.analogReadMilliVolts = (pin: number) => {
      const s = R().sigOfGpio(Math.trunc(pin));
      const v = s && Number.isFinite(s.v) ? s.v : Math.random();
      return Math.round(Math.max(142, Math.min(3130, v * 1000 + (Math.random() - 0.5) * 16)));
    };
    api.analogSetAttenuation = () => {};
    api.analogSetPinAttenuation = () => {};
    api.ADC_11db = 3;
    api.ADC_6db = 2;
    api.ADC_2_5db = 1;
    api.ADC_0db = 0;
  }
  if (fam === "esp32" || fam === "rp2040") {
    api.analogReadResolution = (bits: number) => {
      R().adcBits = Math.max(8, Math.min(fam === "esp32" ? 12 : 16, Math.trunc(bits)));
    };
  }
  if (fam === "avr") {
    api.analogReference = (t: number) => {
      const r = R();
      if (t === 3) r.adcRef = 1.1;
      else if (t === 0) {
        const s = r.sim.sigOf(r.inst.id, "AREF");
        r.adcRef = Number.isFinite(s.v) && s.v > 0 ? s.v : 5;
      } else r.adcRef = 5;
    };
  }
  let pwmRange = 255;
  let pwmFreq = 1000;
  api.analogWrite = (pin: number, value: number) => {
    const p = pinOk(pin, "analogWrite");
    if (p === null) return;
    const r = R();
    if (r.pinHasCap(p, "input-only")) {
      r.hint(`inonly-${p}`, `GPIO${p} is input-only — analogWrite() cannot drive it.`, "error");
      return;
    }
    const st = r.state(p);
    clearSpecial(st);
    st.mode = "out";
    const val = Math.trunc(Number(value) || 0);
    const range = fam === "esp8266" || fam === "rp2040" ? pwmRange : (1 << r.pwmBits) - 1;
    if (fam === "avr" && info.pwmPins && !info.pwmPins.includes(p)) {
      st.level = val < 128 ? 0 : 1;
      r.hint(`nopwm-${p}`, `Pin ${p} has no hardware PWM on the ATmega328P, so analogWrite() acts like digitalWrite() (value < 128 → LOW, ≥ 128 → HIGH). PWM pins are ~3, ~5, ~6, ~9, ~10, ~11.`, "warn");
    } else if (val <= 0) st.level = 0;
    else if (val >= range) st.level = 1;
    else {
      st.level = 1;
      st.duty = val / range;
      st.freq = fam === "avr" ? (p === 5 || p === 6 ? 980 : 490) : pwmFreq;
    }
    r.changed();
  };
  if (fam === "esp32" || fam === "rp2040") {
    api.analogWriteResolution = (bits: number) => {
      R().pwmBits = Math.max(1, Math.min(16, Math.trunc(bits)));
      pwmRange = (1 << R().pwmBits) - 1;
    };
    api.analogWriteFrequency = (f: number) => {
      pwmFreq = f;
    };
  }
  if (fam === "esp8266" || fam === "rp2040") {
    api.analogWriteRange = (r: number) => {
      pwmRange = r;
    };
    api.analogWriteFreq = (f: number) => {
      pwmFreq = f;
    };
  }
  if (fam === "esp32") {
    api.dacWrite = (pin: number, value: number) => {
      const r = R();
      if (pin !== 25 && pin !== 26) {
        r.hint(`dac-${pin}`, `dacWrite(): only GPIO25 (DAC1) and GPIO26 (DAC2) have a DAC on the ESP32.`, "error");
        return;
      }
      const st = r.state(pin);
      clearSpecial(st);
      st.mode = "out";
      st.dac = (u8(value) / 255) * 3.3;
      r.changed();
    };
    api.touchRead = (pin: number) => {
      const r = R();
      const pinId = r.gpioPin.get(pin);
      if (!pinId || !r.pinHasCap(pin, "touch")) return 0;
      const touched = r.sim.peers(r.inst.id, pinId).some((p) => typeof p.model.touched === "function" && (p.model.touched as () => boolean)());
      return Math.round(touched ? 12 + Math.random() * 6 : 68 + Math.random() * 10);
    };
    api.temperatureRead = () => 48 + Math.random() * 4;
    api.hallRead = () => Math.round(Math.random() * 20 - 10);
    // LEDC
    const ledcCh = new Map<number, { freq: number; bits: number; duty: number; tone?: number }>();
    const ledcPins = new Map<number, number>();
    let v3 = false;
    const apply = (pin: number) => {
      const r = R();
      const ch = ledcPins.get(pin);
      const c = ch !== undefined ? ledcCh.get(ch) : undefined;
      const st = r.state(pin);
      clearSpecial(st);
      st.mode = "out";
      if (!c) return;
      const full = 1 << c.bits;
      if (c.tone) st.tone = c.tone;
      else if (c.duty <= 0) st.level = 0;
      else if (c.duty >= full) st.level = 1;
      else {
        st.level = 1;
        st.duty = c.duty / full;
        st.freq = c.freq;
      }
    };
    const chOf = (x: number) => (v3 || ledcPins.has(x) ? (ledcPins.get(x) ?? x) : x);
    Object.assign(api, {
      ledcSetup: (ch: number, freq: number, bits: number) => {
        ledcCh.set(ch, { freq, bits, duty: 0 });
        return freq;
      },
      ledcAttachPin: (pin: number, ch: number) => {
        ledcPins.set(pin, ch);
        apply(pin);
        R().changed();
      },
      ledcAttach: (pin: number, freq: number, bits: number) => {
        v3 = true;
        const ch = 100 + pin;
        ledcCh.set(ch, { freq, bits, duty: 0 });
        ledcPins.set(pin, ch);
        apply(pin);
        R().changed();
        return true;
      },
      ledcAttachChannel: (pin: number, freq: number, bits: number, ch: number) => {
        v3 = true;
        ledcCh.set(ch, { freq, bits, duty: 0 });
        ledcPins.set(pin, ch);
        apply(pin);
        R().changed();
        return true;
      },
      ledcWrite: (x: number, duty: number) => {
        const ch = chOf(x);
        const c = ledcCh.get(ch);
        if (!c) {
          R().hint(`ledc-${x}`, `ledcWrite(${x}, …): channel/pin was never set up with ledcSetup()/ledcAttach().`, "warn");
          return false;
        }
        c.duty = Math.max(0, Math.trunc(duty));
        delete c.tone;
        for (const [pin, cch] of ledcPins) if (cch === ch) apply(pin);
        R().changed();
        return true;
      },
      ledcWriteTone: (x: number, freq: number) => {
        const ch = chOf(x);
        const c = ledcCh.get(ch);
        if (!c) return 0;
        c.tone = freq > 0 ? freq : undefined;
        c.duty = 0;
        for (const [pin, cch] of ledcPins) if (cch === ch) apply(pin);
        R().changed();
        return freq;
      },
      ledcWriteNote: (x: number, note: number, octave: number) => {
        const freqs = [4186, 4435, 4699, 4978, 5274, 5588, 5920, 6272, 6645, 7040, 7459, 7902];
        return api.ledcWriteTone(x, freqs[note] / Math.pow(2, 8 - octave));
      },
      ledcRead: (x: number) => ledcCh.get(chOf(x))?.duty ?? 0,
      ledcDetachPin: (pin: number) => {
        ledcPins.delete(pin);
        const st = R().state(pin);
        clearSpecial(st);
        st.level = 0;
        R().changed();
      },
      ledcDetach: (pin: number) => api.ledcDetachPin(pin),
      ledcChangeFrequency: (x: number, freq: number, bits: number) => {
        const c = ledcCh.get(chOf(x));
        if (c) {
          c.freq = freq;
          c.bits = bits;
        }
        return freq;
      },
    });
  }
  let toneSeq = 0;
  api.tone = (pin: number, freq: number, duration?: number) => {
    const p = pinOk(pin, "tone");
    if (p === null) return;
    const r = R();
    const st = r.state(p);
    clearSpecial(st);
    st.mode = "out";
    st.level = 0;
    if (freq > 0) st.tone = Math.max(31, freq);
    r.changed();
    const my = ++toneSeq;
    if (duration && duration > 0) {
      setTimeout(() => {
        if (live() && toneSeq === my) {
          delete st.tone;
          st.level = 0;
          r.changed();
        }
      }, duration);
    }
  };
  api.noTone = (pin: number) => {
    const p = pinOk(pin, "noTone");
    if (p === null) return;
    const st = R().state(p);
    toneSeq++;
    delete st.tone;
    st.level = 0;
    R().changed();
  };
  const pulseIn = async (pin: number, state: number, timeout = 1000000) => {
    const p = pinOk(pin, "pulseIn");
    if (p === null) return 0;
    const r = R();
    const pinId = r.gpioPin.get(p)!;
    for (const peer of r.sim.peers(r.inst.id, pinId)) {
      const fn = peer.model.pulseIn as ((pin: string, lvl: number, to: number) => number) | undefined;
      if (!fn) continue;
      const us = fn.call(peer.model, peer.pin, state ? 1 : 0, timeout);
      if (us > 0 && us <= timeout) {
        if (us > 4000) await r.sleep(us / 1000);
        check();
        return Math.round(us);
      }
      if (us > timeout) {
        await r.sleep(timeout / 1000);
        check();
        return 0;
      }
    }
    const s = r.sigOfGpio(p);
    if (s && s.freq && s.duty !== undefined && s.duty > 0 && s.duty < 1) {
      const period = 1e6 / s.freq;
      return Math.round(state ? s.duty * period : (1 - s.duty) * period);
    }
    await r.sleep(Math.min(timeout / 1000, 3000));
    check();
    return 0;
  };
  api.pulseIn = pulseIn;
  api.pulseInLong = pulseIn;
  api.shiftOut = (data: number, clock: number, order: number, val: number) => {
    const r = R();
    for (let i = 0; i < 8; i++) {
      const bit = order === 0 ? (val >> i) & 1 : (val >> (7 - i)) & 1;
      r.writePins([[data, bit]]);
      r.writePins([[clock, 1]]);
      r.writePins([[clock, 0]]);
    }
  };
  api.shiftIn = (data: number, clock: number, order: number) => {
    const r = R();
    let v = 0;
    for (let i = 0; i < 8; i++) {
      r.writePins([[clock, 1]]);
      const b = r.readLevel(data, false);
      v |= order === 0 ? b << i : b << (7 - i);
      r.writePins([[clock, 0]]);
    }
    return v;
  };
  api.digitalPinToInterrupt = (p: number) => (fam === "avr" ? (p === 2 ? 0 : p === 3 ? 1 : -1) : p);
  api.attachInterrupt = (n: number, fn: () => unknown, mode: number) => {
    const r = R();
    let pin = n;
    if (fam === "avr") {
      if (n === 0) pin = 2;
      else if (n === 1) pin = 3;
      else {
        r.hint(`int-${n}`, `attachInterrupt(${n}, …): the ATmega328P only has interrupt 0 (pin 2) and 1 (pin 3). Use digitalPinToInterrupt(pin).`, "error");
        return;
      }
    }
    if (typeof fn !== "function") return;
    r.interrupts.set(pin, { fn, mode, last: r.readLevel(pin, false) });
  };
  api.detachInterrupt = (n: number) => {
    const pin = fam === "avr" ? (n === 0 ? 2 : n === 1 ? 3 : n) : n;
    R().interrupts.delete(pin);
  };

  // --------------------------------------------------------------- Serial
  const stubPort: any = new Proxy({}, { get: () => () => 0 });
  api.Serial = rt ? rt.serial : stubPort;
  if (fam === "esp32" || fam === "rp2040") {
    api.Serial1 = rt ? rt.ports[1] : stubPort;
    api.Serial2 = rt ? rt.ports[2] : stubPort;
  }
  if (fam === "esp8266") api.Serial1 = rt ? rt.ports[1] : stubPort;
  cls(
    "SoftwareSerial",
    class SoftwareSerial extends UARTPort {
      constructor(rx: number, tx: number) {
        super(R(), "SoftwareSerial", "soft", rx, tx);
        R().ports.push(this);
      }
      listen() {
        return true;
      }
      isListening() {
        return true;
      }
    },
  );
  if (fam === "esp32") {
    cls(
      "HardwareSerial",
      class HardwareSerial {
        constructor(n: number) {
          return R().ports[Math.max(0, Math.min(2, n))] as any;
        }
      },
    );
  }

  // ----------------------------------------------------------------- I2C
  const wire = { sda: info.i2c.sda, scl: info.i2c.scl };
  const i2cFind = (addr: number): any => {
    const r = R();
    const sdaPin = r.gpioPin.get(wire.sda);
    const sclPin = r.gpioPin.get(wire.scl);
    if (!sdaPin || !sclPin) return null;
    const sclNet = r.sim.netId(r.inst.id, sclPin);
    const hits = r.sim
      .peers(r.inst.id, sdaPin)
      .filter((p) => p.pin === "SDA" && typeof p.model.i2cAddr === "function" && r.sim.netId(p.id, "SCL") === sclNet)
      .filter((p) => (p.model.i2cAddr as () => number | null)() === addr);
    if (hits.length > 1) r.hint(`i2c-dup-${addr}`, `Two devices answer at I2C address 0x${hex2(addr)} — their data collides on the bus.`, "error");
    return hits[0]?.model ?? null;
  };
  class TwoWire {
    txAddr = 0;
    tx: number[] = [];
    rx: number[] = [];
    begin(sda?: number, scl?: number) {
      if (fam !== "avr" && typeof sda === "number" && typeof scl === "number" && sda >= 0) {
        wire.sda = sda;
        wire.scl = scl;
      }
      return true;
    }
    setPins(sda: number, scl: number) {
      wire.sda = sda;
      wire.scl = scl;
      return true;
    }
    setSDA(p: number) {
      wire.sda = p;
    }
    setSCL(p: number) {
      wire.scl = p;
    }
    setClock() {}
    beginTransmission(addr: number) {
      this.txAddr = addr & 0x7f;
      this.tx = [];
    }
    write(v: any, len?: number) {
      if (typeof v === "number") this.tx.push(v & 0xff);
      else if (typeof v === "string") for (const c of v) this.tx.push(c.charCodeAt(0) & 0xff);
      else if (Array.isArray(v)) this.tx.push(...v.slice(0, len ?? v.length).map((x: number) => x & 0xff));
      return 1;
    }
    endTransmission() {
      const d = i2cFind(this.txAddr);
      if (!d) return 2;
      if (this.tx.length) d.i2cWrite(this.tx);
      return 0;
    }
    requestFrom(addr: number, n: number) {
      const d = i2cFind(addr & 0x7f);
      this.rx = d ? d.i2cRead(n) : [];
      return this.rx.length;
    }
    available() {
      return this.rx.length;
    }
    read() {
      return this.rx.length ? this.rx.shift()! : -1;
    }
    peek() {
      return this.rx.length ? this.rx[0] : -1;
    }
    end() {}
  }
  api.Wire = new TwoWire();
  if (fam !== "avr") api.Wire1 = new TwoWire();
  api.TwoWire = TwoWire;
  const regRead = (addr: number, reg: number, n: number) => {
    const d = i2cFind(addr);
    if (!d) return null;
    d.i2cWrite([reg]);
    return d.i2cRead(n) as number[];
  };
  const regWrite = (addr: number, reg: number, val: number) => {
    const d = i2cFind(addr);
    if (!d) return false;
    d.i2cWrite([reg, val]);
    return true;
  };
  api.SPI = { begin() {}, end() {}, transfer: (b: number) => b & 0, beginTransaction() {}, endTransaction() {}, setFrequency() {} };
  api.SPISettings = class {};

  // devices on a pin
  const devsOn = (gpio: number, pinName?: string, method?: string) => {
    const r = R();
    const pinId = r.gpioPin.get(gpio);
    if (!pinId) return [];
    return r.sim.peers(r.inst.id, pinId).filter((p) => (!pinName || p.pin === pinName) && (!method || typeof p.model[method] === "function"));
  };

  // ---------------------------------------------------------------- Servo
  cls(
    "Servo",
    class Servo {
      pin = -1;
      min = 544;
      max = 2400;
      us = 1500;
      attach(pin: number, min = 544, max = 2400) {
        const p = pinOk(pin, "Servo.attach");
        if (p === null) return 0;
        this.pin = p;
        this.min = min;
        this.max = max;
        const st = R().state(p);
        clearSpecial(st);
        st.mode = "out";
        st.servoUs = this.us;
        R().changed();
        return 1;
      }
      setPeriodHertz() {}
      attached() {
        return this.pin >= 0;
      }
      write(a: number) {
        if (a < 200) {
          const ang = Math.max(0, Math.min(180, a));
          this.us = Math.round(this.min + ((this.max - this.min) * ang) / 180);
        } else this.us = a;
        this.push();
      }
      writeMicroseconds(us: number) {
        this.us = Math.max(this.min, Math.min(this.max, us));
        this.push();
      }
      read() {
        return Math.round(((this.us - this.min) * 180) / (this.max - this.min));
      }
      readMicroseconds() {
        return this.us;
      }
      detach() {
        if (this.pin < 0) return;
        const st = R().state(this.pin);
        delete st.servoUs;
        st.level = 0;
        this.pin = -1;
        R().changed();
      }
      private push() {
        if (this.pin < 0) return;
        const st = R().state(this.pin);
        st.mode = "out";
        st.servoUs = this.us;
        R().changed();
      }
    },
  );
  api.ESP32PWM = { allocateTimer() {} };

  // ------------------------------------------------------------------ DHT
  cls(
    "DHT",
    class DHT {
      last = -3000;
      ok = false;
      t = NaN;
      h = NaN;
      constructor(
        public pin: number,
        public type: number = 22,
      ) {}
      begin() {
        const r = R();
        const st = r.state(this.pin);
        st.mode = "pullup";
        r.changed();
        this.last = r.millisRaw() - 3000;
      }
      read(force = false) {
        const r = R();
        const t = r.millisRaw();
        if (!force && t - this.last < 2000) return this.ok;
        this.last = t;
        const dev = devsOn(this.pin, "DATA", "dhtRead")[0];
        if (!dev) {
          this.ok = false;
          return false;
        }
        const res = (dev.model.dhtRead as () => { ok: boolean; bytes: number[] })();
        if (!res.ok) {
          this.ok = false;
          return false;
        }
        const b = res.bytes;
        if (((b[0] + b[1] + b[2] + b[3]) & 0xff) !== b[4]) {
          this.ok = false;
          return false;
        }
        if (this.type === 11 || this.type === 12) {
          this.h = b[0] + b[1] * 0.1;
          this.t = b[2] + (b[3] & 0x0f) * 0.1;
          if (b[3] & 0x80) this.t = -this.t;
        } else {
          this.h = ((b[0] << 8) | b[1]) * 0.1;
          this.t = (((b[2] & 0x7f) << 8) | b[3]) * 0.1;
          if (b[2] & 0x80) this.t = -this.t;
        }
        this.ok = true;
        return true;
      }
      readTemperature(f = false, force = false) {
        if (!this.read(force)) return NaN;
        return f ? this.t * 1.8 + 32 : this.t;
      }
      readHumidity(force = false) {
        if (!this.read(force)) return NaN;
        return this.h;
      }
      convertCtoF(c: number) {
        return c * 1.8 + 32;
      }
      convertFtoC(f: number) {
        return (f - 32) * 0.55555;
      }
      computeHeatIndex(t: number, h: number, isF = true) {
        let T = isF ? t : t * 1.8 + 32;
        let hi = 0.5 * (T + 61 + (T - 68) * 1.2 + h * 0.094);
        if (hi > 79) {
          hi = -42.379 + 2.04901523 * T + 10.14333127 * h - 0.22475541 * T * h - 0.00683783 * T * T - 0.05481717 * h * h + 0.00122874 * T * T * h + 0.00085282 * T * h * h - 0.00000199 * T * T * h * h;
          if (h < 13 && T >= 80 && T <= 112) hi -= ((13 - h) * 0.25) * Math.sqrt((17 - Math.abs(T - 95)) * 0.05882);
          else if (h > 85 && T >= 80 && T <= 87) hi += ((h - 85) * 0.1) * ((87 - T) * 0.2);
        }
        T = hi;
        return isF ? T : (T - 32) * 0.55555;
      }
    },
  );

  // ------------------------------------------------------------- NeoPixel
  cls(
    "Adafruit_NeoPixel",
    class Adafruit_NeoPixel {
      px: number[];
      br = 0;
      constructor(
        public n = 0,
        public pin = -1,
        public type = 0x52,
      ) {
        this.px = new Array(n).fill(0);
      }
      begin() {
        if (this.pin >= 0) api.pinMode(this.pin, MODE.OUTPUT);
      }
      updateLength(n: number) {
        this.n = n;
        this.px = new Array(n).fill(0);
      }
      setPin(p: number) {
        this.pin = p;
      }
      updateType(t: number) {
        this.type = t;
      }
      numPixels() {
        return this.n;
      }
      static Color(r: number, g: number, b: number) {
        return ((r & 255) << 16) | ((g & 255) << 8) | (b & 255);
      }
      Color(r: number, g: number, b: number) {
        return ((r & 255) << 16) | ((g & 255) << 8) | (b & 255);
      }
      setPixelColor(i: number, r: number, g?: number, b?: number) {
        if (i < 0 || i >= this.n) return;
        let c = g === undefined ? r >>> 0 : ((r & 255) << 16) | ((g & 255) << 8) | ((b ?? 0) & 255);
        if (this.br) {
          const s = (x: number) => ((x & 255) * this.br) >> 8;
          c = (s(c >> 16) << 16) | (s(c >> 8) << 8) | s(c);
        }
        this.px[i] = c & 0xffffff;
      }
      getPixelColor(i: number) {
        const c = this.px[i] ?? 0;
        if (!this.br) return c;
        const s = (x: number) => Math.min(255, (((x & 255) << 8) / this.br) | 0);
        return (s(c >> 16) << 16) | (s(c >> 8) << 8) | s(c);
      }
      fill(c = 0, first = 0, count = 0) {
        const end = count ? Math.min(this.n, first + count) : this.n;
        for (let i = first; i < end; i++) this.setPixelColor(i, c);
      }
      clear() {
        this.px.fill(0);
      }
      setBrightness(b: number) {
        const nb = (b + 1) & 255;
        if (nb !== this.br) {
          const old = this.br - 1;
          const scale = old === 0 ? 0 : nb === 1 ? 0 : (((nb << 8) - 1) / (old & 255)) | 0;
          if (this.br) {
            this.px = this.px.map((c) => {
              const s = (x: number) => Math.min(255, ((x & 255) * scale) >> 8);
              return (s(c >> 16) << 16) | (s(c >> 8) << 8) | s(c);
            });
          }
          this.br = nb;
        }
      }
      getBrightness() {
        return (this.br - 1) & 255;
      }
      canShow() {
        return true;
      }
      static ColorHSV(hue = 0, sat = 255, val = 255) {
        hue = ((hue & 0xffff) * 1530 + 32768) / 65536;
        hue = Math.floor(hue);
        let r: number, g: number, b: number;
        if (hue < 510) {
          b = 0;
          if (hue < 255) {
            r = 255;
            g = hue;
          } else {
            r = 510 - hue;
            g = 255;
          }
        } else if (hue < 1020) {
          r = 0;
          if (hue < 765) {
            g = 255;
            b = hue - 510;
          } else {
            g = 1020 - hue;
            b = 255;
          }
        } else if (hue < 1530) {
          g = 0;
          if (hue < 1275) {
            r = hue - 1020;
            b = 255;
          } else {
            r = 255;
            b = 1530 - hue;
          }
        } else {
          r = 255;
          g = b = 0;
        }
        const v1 = 1 + val;
        const s1 = 1 + sat;
        const s2 = 255 - sat;
        const f = (x: number) => ((((x * s1) >> 8) + s2) * v1) >> 8;
        return (f(r) << 16) | (f(g) << 8) | f(b);
      }
      ColorHSV(h?: number, s?: number, v?: number) {
        return Adafruit_NeoPixel.ColorHSV(h, s, v);
      }
      static gamma8(x: number) {
        return Math.round(Math.pow((x & 255) / 255, 2.6) * 255);
      }
      static gamma32(c: number) {
        const g = Adafruit_NeoPixel.gamma8;
        return (g(c >> 16) << 16) | (g(c >> 8) << 8) | g(c);
      }
      gamma32(c: number) {
        return Adafruit_NeoPixel.gamma32(c);
      }
      gamma8(x: number) {
        return Adafruit_NeoPixel.gamma8(x);
      }
      rainbow(first = 0, reps = 1, sat = 255, bri = 255, gammify = true) {
        for (let i = 0; i < this.n; i++) {
          const hue = first + Math.floor((i * reps * 65536) / this.n);
          let c = Adafruit_NeoPixel.ColorHSV(hue, sat, bri);
          if (gammify) c = Adafruit_NeoPixel.gamma32(c);
          this.setPixelColor(i, c);
        }
      }
      show() {
        if (this.pin < 0) return;
        const t = this.type & 0xff;
        const rO = (t >> 4) & 3;
        const gO = (t >> 2) & 3;
        const bO = t & 3;
        const bytes: number[] = [];
        for (const c of this.px) {
          const o = [0, 0, 0];
          o[rO] = (c >> 16) & 255;
          o[gO] = (c >> 8) & 255;
          o[bO] = c & 255;
          bytes.push(...o);
        }
        for (const d of devsOn(this.pin, "DIN", "neoShow")) (d.model.neoShow as (b: number[]) => void)(bytes);
      }
    },
  );

  // ------------------------------------------------------- LCD (PCF8574)
  cls(
    "LiquidCrystal_I2C",
    class LiquidCrystal_I2C {
      ctl = 0x04;
      mode = 0x02;
      constructor(
        public addr: number,
        public cols = 16,
        public rows = 2,
      ) {}
      private d() {
        return i2cFind(this.addr);
      }
      private cmd(b: number) {
        this.d()?.lcd?.(b & 0xff, 0);
      }
      private data(b: number) {
        this.d()?.lcd?.(b & 0xff, 1);
      }
      init() {
        this.begin();
      }
      begin() {
        const d = this.d();
        if (!d) {
          R().hint(`lcd-${this.addr}`, `LCD: no device acknowledged at I2C address 0x${hex2(this.addr)}. Check SDA/SCL wiring, power, and the address (0x27 or 0x3F).`, "warn");
          return;
        }
        d.lcdBacklight?.(false);
        this.cmd(0x28);
        this.ctl = 0x04;
        this.cmd(0x08 | this.ctl);
        this.cmd(0x01);
        this.mode = 0x02;
        this.cmd(0x04 | this.mode);
        this.cmd(0x02);
      }
      clear() {
        this.cmd(0x01);
      }
      home() {
        this.cmd(0x02);
      }
      setCursor(c: number, r: number) {
        const off = [0x00, 0x40, 0x14, 0x54];
        if (r >= this.rows) r = this.rows - 1;
        this.cmd(0x80 | (c + off[Math.max(0, r)]));
      }
      print(v: any, arg?: number) {
        const s = printValue(v, arg);
        for (const ch of s) this.data(ch.charCodeAt(0));
        return s.length;
      }
      println(v?: any, arg?: number) {
        const n = v === undefined ? 0 : this.print(v, arg);
        this.data(13);
        this.data(10);
        return n + 2;
      }
      printf(fmt: string, ...a: any[]) {
        return this.print(cprintf(fmt, a));
      }
      write(c: any) {
        this.data(typeof c === "number" ? c : String(c).charCodeAt(0));
        return 1;
      }
      printstr(s: string) {
        this.print(s);
      }
      display() {
        this.ctl |= 0x04;
        this.cmd(0x08 | this.ctl);
      }
      noDisplay() {
        this.ctl &= ~0x04;
        this.cmd(0x08 | this.ctl);
      }
      cursor() {
        this.ctl |= 0x02;
        this.cmd(0x08 | this.ctl);
      }
      noCursor() {
        this.ctl &= ~0x02;
        this.cmd(0x08 | this.ctl);
      }
      blink() {
        this.ctl |= 0x01;
        this.cmd(0x08 | this.ctl);
      }
      noBlink() {
        this.ctl &= ~0x01;
        this.cmd(0x08 | this.ctl);
      }
      scrollDisplayLeft() {
        this.cmd(0x18);
      }
      scrollDisplayRight() {
        this.cmd(0x1c);
      }
      leftToRight() {
        this.mode |= 0x02;
        this.cmd(0x04 | this.mode);
      }
      rightToLeft() {
        this.mode &= ~0x02;
        this.cmd(0x04 | this.mode);
      }
      autoscroll() {
        this.mode |= 0x01;
        this.cmd(0x04 | this.mode);
      }
      noAutoscroll() {
        this.mode &= ~0x01;
        this.cmd(0x04 | this.mode);
      }
      createChar(loc: number, bytes: number[]) {
        this.cmd(0x40 | ((loc & 7) << 3));
        for (let i = 0; i < 8; i++) this.data(bytes[i] ?? 0);
      }
      backlight() {
        this.d()?.lcdBacklight?.(true);
      }
      noBacklight() {
        this.d()?.lcdBacklight?.(false);
      }
      setBacklight(v: number) {
        this.d()?.lcdBacklight?.(!!v);
      }
    },
  );

  // ------------------------------------------------------- GFX / SSD1306
  class GFX {
    cx = 0;
    cy = 0;
    sx = 1;
    sy = 1;
    fg = 1;
    bg = 1;
    wrap = true;
    rot = 0;
    constructor(
      public W: number,
      public H: number,
    ) {}
    width() {
      return this.rot & 1 ? this.H : this.W;
    }
    height() {
      return this.rot & 1 ? this.W : this.H;
    }
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    drawPixel(_x: number, _y: number, _c: number) {}
    getPixel(_x: number, _y: number) {
      void _x;
      void _y;
      return 0;
    }
    setRotation(r: number) {
      this.rot = r & 3;
    }
    getRotation() {
      return this.rot;
    }
    drawFastHLine(x: number, y: number, w: number, c: number) {
      for (let i = 0; i < w; i++) this.drawPixel(x + i, y, c);
    }
    drawFastVLine(x: number, y: number, h: number, c: number) {
      for (let i = 0; i < h; i++) this.drawPixel(x, y + i, c);
    }
    fillRect(x: number, y: number, w: number, h: number, c: number) {
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.drawPixel(x + i, y + j, c);
    }
    fillScreen(c: number) {
      this.fillRect(0, 0, this.width(), this.height(), c);
    }
    drawRect(x: number, y: number, w: number, h: number, c: number) {
      this.drawFastHLine(x, y, w, c);
      this.drawFastHLine(x, y + h - 1, w, c);
      this.drawFastVLine(x, y, h, c);
      this.drawFastVLine(x + w - 1, y, h, c);
    }
    drawLine(x0: number, y0: number, x1: number, y1: number, c: number) {
      x0 = Math.round(x0);
      y0 = Math.round(y0);
      x1 = Math.round(x1);
      y1 = Math.round(y1);
      const dx = Math.abs(x1 - x0);
      const dy = -Math.abs(y1 - y0);
      const sx = x0 < x1 ? 1 : -1;
      const sy = y0 < y1 ? 1 : -1;
      let err = dx + dy;
      for (let guard = 0; guard < 4096; guard++) {
        this.drawPixel(x0, y0, c);
        if (x0 === x1 && y0 === y1) break;
        const e2 = 2 * err;
        if (e2 >= dy) {
          err += dy;
          x0 += sx;
        }
        if (e2 <= dx) {
          err += dx;
          y0 += sy;
        }
      }
    }
    drawCircle(x0: number, y0: number, r: number, c: number) {
      let f = 1 - r;
      let dx = 1;
      let dy = -2 * r;
      let x = 0;
      let y = r;
      this.drawPixel(x0, y0 + r, c);
      this.drawPixel(x0, y0 - r, c);
      this.drawPixel(x0 + r, y0, c);
      this.drawPixel(x0 - r, y0, c);
      while (x < y) {
        if (f >= 0) {
          y--;
          dy += 2;
          f += dy;
        }
        x++;
        dx += 2;
        f += dx;
        for (const [a, b] of [
          [x, y],
          [y, x],
        ]) {
          this.drawPixel(x0 + a, y0 + b, c);
          this.drawPixel(x0 - a, y0 + b, c);
          this.drawPixel(x0 + a, y0 - b, c);
          this.drawPixel(x0 - a, y0 - b, c);
        }
      }
    }
    fillCircle(x0: number, y0: number, r: number, c: number) {
      for (let y = -r; y <= r; y++) {
        const w = Math.floor(Math.sqrt(r * r - y * y));
        this.drawFastHLine(x0 - w, y0 + y, 2 * w + 1, c);
      }
    }
    drawRoundRect(x: number, y: number, w: number, h: number, r: number, c: number) {
      this.drawFastHLine(x + r, y, w - 2 * r, c);
      this.drawFastHLine(x + r, y + h - 1, w - 2 * r, c);
      this.drawFastVLine(x, y + r, h - 2 * r, c);
      this.drawFastVLine(x + w - 1, y + r, h - 2 * r, c);
      for (let a = 0; a < 90; a += 3) {
        const rad = (a * Math.PI) / 180;
        const dx = Math.round(r * Math.cos(rad));
        const dy = Math.round(r * Math.sin(rad));
        this.drawPixel(x + r - dx, y + r - dy, c);
        this.drawPixel(x + w - 1 - r + dx, y + r - dy, c);
        this.drawPixel(x + r - dx, y + h - 1 - r + dy, c);
        this.drawPixel(x + w - 1 - r + dx, y + h - 1 - r + dy, c);
      }
    }
    fillRoundRect(x: number, y: number, w: number, h: number, r: number, c: number) {
      for (let j = 0; j < h; j++) {
        let inset = 0;
        if (j < r) inset = r - Math.round(Math.sqrt(r * r - (r - j) * (r - j)));
        else if (j >= h - r) inset = r - Math.round(Math.sqrt(r * r - (j - (h - 1 - r)) ** 2));
        this.drawFastHLine(x + inset, y + j, w - 2 * inset, c);
      }
    }
    drawTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, c: number) {
      this.drawLine(x0, y0, x1, y1, c);
      this.drawLine(x1, y1, x2, y2, c);
      this.drawLine(x2, y2, x0, y0, c);
    }
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, c: number) {
      const minY = Math.min(y0, y1, y2);
      const maxY = Math.max(y0, y1, y2);
      const edges = [
        [x0, y0, x1, y1],
        [x1, y1, x2, y2],
        [x2, y2, x0, y0],
      ];
      for (let y = minY; y <= maxY; y++) {
        const xs: number[] = [];
        for (const [ax, ay, bx, by] of edges) {
          if (ay === by) continue;
          if ((y >= ay && y <= by) || (y >= by && y <= ay)) xs.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
        }
        if (xs.length >= 2) {
          const a = Math.round(Math.min(...xs));
          const b = Math.round(Math.max(...xs));
          this.drawFastHLine(a, y, b - a + 1, c);
        }
      }
    }
    drawBitmap(x: number, y: number, bmp: number[], w: number, h: number, c: number, bg?: number) {
      const bw = (w + 7) >> 3;
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
          const on = (bmp[j * bw + (i >> 3)] ?? 0) & (0x80 >> (i & 7));
          if (on) this.drawPixel(x + i, y + j, c);
          else if (bg !== undefined) this.drawPixel(x + i, y + j, bg);
        }
    }
    drawXBitmap(x: number, y: number, bmp: number[], w: number, h: number, c: number) {
      const bw = (w + 7) >> 3;
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if ((bmp[j * bw + (i >> 3)] ?? 0) & (1 << (i & 7))) this.drawPixel(x + i, y + j, c);
    }
    drawChar(x: number, y: number, code: number, c: number, bg: number, sx: number, sy = sx) {
      const g = glyph(code);
      for (let i = 0; i < 6; i++) {
        let line = i < 5 ? g[i] : 0;
        for (let j = 0; j < 8; j++, line >>= 1) {
          if (line & 1) this.fillRect(x + i * sx, y + j * sy, sx, sy, c);
          else if (bg !== c) this.fillRect(x + i * sx, y + j * sy, sx, sy, bg);
        }
      }
    }
    setCursor(x: number, y: number) {
      this.cx = x;
      this.cy = y;
    }
    getCursorX() {
      return this.cx;
    }
    getCursorY() {
      return this.cy;
    }
    setTextSize(s: number, sy?: number) {
      this.sx = Math.max(1, Math.trunc(s));
      this.sy = Math.max(1, Math.trunc(sy ?? s));
    }
    setTextColor(c: number, bg?: number) {
      this.fg = c;
      this.bg = bg ?? c;
    }
    setTextWrap(w: boolean) {
      this.wrap = w;
    }
    cp437() {}
    setFont() {}
    write(c: any) {
      const code = typeof c === "number" ? c : String(c).charCodeAt(0);
      if (code === 10) {
        this.cx = 0;
        this.cy += this.sy * 8;
      } else if (code !== 13) {
        if (this.wrap && this.cx + this.sx * 6 > this.width()) {
          this.cx = 0;
          this.cy += this.sy * 8;
        }
        this.drawChar(this.cx, this.cy, code, this.fg, this.bg, this.sx, this.sy);
        this.cx += this.sx * 6;
      }
      return 1;
    }
    print(v: any, arg?: number) {
      const s = printValue(v, arg);
      for (const ch of s) this.write(ch.charCodeAt(0));
      return s.length;
    }
    println(v?: any, arg?: number) {
      const n = v === undefined ? 0 : this.print(v, arg);
      this.write(10);
      return n + 1;
    }
    printf(fmt: string, ...a: any[]) {
      return this.print(cprintf(fmt, a));
    }
  }
  api.Adafruit_GFX = GFX;
  cls(
    "Adafruit_SSD1306",
    class Adafruit_SSD1306 extends GFX {
      buf: Uint8Array;
      addr = 0x3c;
      constructor(w = 128, h = 64) {
        super(w, h);
        this.buf = new Uint8Array((w * h) / 8);
      }
      private dev() {
        return i2cFind(this.addr);
      }
      begin(vcc = 2, addr = 0x3c) {
        this.addr = addr;
        if (fam === "avr" && rt) {
          const need = this.buf.length;
          const free = 2048 - rt.ramUsed - 220; // stack + heap overhead
          if (free < need) {
            rt.hint("ssd1306-ram", `Adafruit_SSD1306 could not malloc its ${need}-byte frame buffer: only ~${Math.max(0, free)} bytes of the ATmega328P's 2 KB RAM are free. Wrap string literals in F("…"), drop libraries, or use an ESP32.`, "error");
            return false;
          }
        }
        const d = this.dev();
        if (!d) return false;
        const ext = vcc === 1;
        d.i2cWrite([
          0x00, 0xae, 0xd5, 0x80, 0xa8, this.H - 1, 0xd3, 0x00, 0x40, 0x8d, ext ? 0x10 : 0x14, 0x20, 0x00, 0xa1, 0xc8, 0xda, this.H === 64 ? 0x12 : 0x02, 0x81,
          ext ? 0x9f : 0xcf, 0xd9, ext ? 0x22 : 0xf1, 0xdb, 0x40, 0xa4, 0xa6, 0x2e, 0xaf,
        ]);
        this.buf.fill(0);
        return true;
      }
      drawPixel(x: number, y: number, c: number) {
        x = Math.trunc(x);
        y = Math.trunc(y);
        if (x < 0 || y < 0 || x >= this.width() || y >= this.height()) return;
        switch (this.rot) {
          case 1:
            [x, y] = [this.W - y - 1, x];
            break;
          case 2:
            x = this.W - x - 1;
            y = this.H - y - 1;
            break;
          case 3:
            [x, y] = [y, this.H - x - 1];
            break;
        }
        const i = x + (y >> 3) * this.W;
        const bit = 1 << (y & 7);
        if (c === 1) this.buf[i] |= bit;
        else if (c === 0) this.buf[i] &= ~bit;
        else if (c === 2) this.buf[i] ^= bit;
      }
      getPixel(x: number, y: number) {
        if (x < 0 || y < 0 || x >= this.W || y >= this.H) return 0;
        return (this.buf[x + (y >> 3) * this.W] >> (y & 7)) & 1;
      }
      clearDisplay() {
        this.buf.fill(0);
      }
      display() {
        const d = this.dev();
        if (!d) return;
        d.i2cWrite([0x00, 0x22, 0x00, 0xff, 0x21, 0x00, this.W - 1]);
        d.i2cWrite([0x40, ...this.buf]);
      }
      invertDisplay(i: boolean) {
        this.dev()?.i2cWrite([0x00, i ? 0xa7 : 0xa6]);
      }
      dim(d: boolean) {
        this.dev()?.i2cWrite([0x00, 0x81, d ? 0 : 0xcf]);
      }
      ssd1306_command(c: number) {
        this.dev()?.i2cWrite([0x00, c & 0xff]);
      }
      startscrollright() {}
      startscrollleft() {}
      stopscroll() {}
      getBuffer() {
        return this.buf;
      }
    },
  );

  // -------------------------------------------------------------- MPU6050
  class sensors_event_t {
    acceleration = { x: 0, y: 0, z: 0 };
    gyro = { x: 0, y: 0, z: 0 };
    temperature = 0;
    pressure = 0;
    relative_humidity = 0;
    light = 0;
    timestamp = 0;
  }
  cls("sensors_event_t", sensors_event_t);
  cls(
    "Adafruit_MPU6050",
    class Adafruit_MPU6050 {
      addr = 0x68;
      aRange = 0;
      gRange = 0;
      begin(addr = 0x68) {
        this.addr = addr;
        const who = regRead(addr, 0x75, 1);
        if (!who || who[0] !== 0x68) return false;
        regWrite(addr, 0x6b, 0x01);
        regWrite(addr, 0x1c, 0);
        regWrite(addr, 0x1b, 0);
        return true;
      }
      setAccelerometerRange(r: number) {
        this.aRange = r & 3;
        regWrite(this.addr, 0x1c, this.aRange << 3);
      }
      getAccelerometerRange() {
        return this.aRange;
      }
      setGyroRange(r: number) {
        this.gRange = r & 3;
        regWrite(this.addr, 0x1b, this.gRange << 3);
      }
      getGyroRange() {
        return this.gRange;
      }
      setFilterBandwidth(b: number) {
        regWrite(this.addr, 0x1a, b & 7);
      }
      getFilterBandwidth() {
        return 0;
      }
      setSampleRateDivisor() {}
      enableSleep(s: boolean) {
        regWrite(this.addr, 0x6b, s ? 0x40 : 0x01);
      }
      getEvent(a: sensors_event_t, g: sensors_event_t, t: sensors_event_t) {
        const raw = regRead(this.addr, 0x3b, 14);
        if (!raw) return false;
        const s16 = (i: number) => (((raw[i] << 8) | raw[i + 1]) << 16) >> 16;
        const aScale = [16384, 8192, 4096, 2048][this.aRange];
        const gScale = [131, 65.5, 32.8, 16.4][this.gRange];
        const G = 9.80665;
        if (a) a.acceleration = { x: (s16(0) / aScale) * G, y: (s16(2) / aScale) * G, z: (s16(4) / aScale) * G };
        if (t) t.temperature = s16(6) / 340 + 36.53;
        if (g) g.gyro = { x: ((s16(8) / gScale) * Math.PI) / 180, y: ((s16(10) / gScale) * Math.PI) / 180, z: ((s16(12) / gScale) * Math.PI) / 180 };
        return true;
      }
    },
  );

  // --------------------------------------------------------------- BMP280
  const BMP: any = class Adafruit_BMP280 {
    static MODE_NORMAL = 3;
    static MODE_FORCED = 1;
    static MODE_SLEEP = 0;
    static SAMPLING_NONE = 0;
    static SAMPLING_X1 = 1;
    static SAMPLING_X2 = 2;
    static SAMPLING_X4 = 3;
    static SAMPLING_X8 = 4;
    static SAMPLING_X16 = 5;
    static FILTER_OFF = 0;
    static FILTER_X2 = 1;
    static FILTER_X4 = 2;
    static FILTER_X8 = 3;
    static FILTER_X16 = 4;
    static STANDBY_MS_1 = 0;
    static STANDBY_MS_63 = 1;
    static STANDBY_MS_125 = 2;
    static STANDBY_MS_250 = 3;
    static STANDBY_MS_500 = 4;
    static STANDBY_MS_1000 = 5;
    static STANDBY_MS_2000 = 6;
    static STANDBY_MS_4000 = 7;
    addr = 0x77;
    begin(addr = 0x77, chip = 0x58) {
      this.addr = addr;
      const id = regRead(addr, 0xd0, 1);
      if (!id) {
        const other = addr === 0x77 ? 0x76 : 0x77;
        if (i2cFind(other))
          R().hint(`bmp-addr`, `BMP280: nothing at 0x${hex2(addr)}, but a device answers at 0x${hex2(other)}. Try bmp.begin(0x${hex2(other)}).`, "warn");
        return false;
      }
      return id[0] === chip;
    }
    private rd() {
      const d = i2cFind(this.addr);
      return d?.bmpRead ? (d.bmpRead() as { t: number; p: number }) : null;
    }
    setSampling() {}
    readTemperature() {
      return this.rd()?.t ?? NaN;
    }
    readPressure() {
      return this.rd()?.p ?? NaN;
    }
    readAltitude(sea = 1013.25) {
      const p = this.readPressure() / 100;
      return 44330 * (1 - Math.pow(p / sea, 0.1903));
    }
    seaLevelForAltitude(alt: number, p: number) {
      return p / Math.pow(1 - alt / 44330, 5.255);
    }
    sensorID() {
      return 0x58;
    }
    getStatus() {
      return 0;
    }
  };
  cls("Adafruit_BMP280", BMP);

  // ---------------------------------------------------- OneWire / DS18B20
  cls(
    "OneWire",
    class OneWire {
      constructor(public pin: number) {}
      reset() {
        return devsOn(this.pin, "DQ", "dsRead").length ? 1 : 0;
      }
      write() {}
      read() {
        return 0;
      }
      reset_search() {}
      search() {
        return false;
      }
      select() {}
      skip() {}
    },
  );
  cls(
    "DallasTemperature",
    class DallasTemperature {
      wait = true;
      res = 12;
      constructor(public ow: { pin: number }) {}
      private devs() {
        return this.ow ? devsOn(this.ow.pin, "DQ", "dsRead") : [];
      }
      begin() {
        const r = R();
        const st = r.state(this.ow.pin);
        if (st.mode !== "out") st.mode = "in";
        r.changed();
      }
      getDeviceCount() {
        return this.devs().length;
      }
      getDS18Count() {
        return this.devs().length;
      }
      setResolution(bits: number) {
        this.res = Math.max(9, Math.min(12, bits));
      }
      getResolution() {
        return this.res;
      }
      setWaitForConversion(w: boolean) {
        this.wait = w;
      }
      isConversionComplete() {
        return true;
      }
      async requestTemperatures() {
        for (const d of this.devs()) (d.model.dsConvert as (r: number) => void)(this.res);
        if (this.wait) await R().sleep([94, 188, 375, 750][this.res - 9]);
        check();
        return true;
      }
      getTempCByIndex(i: number) {
        const d = this.devs()[i];
        return d ? (d.model.dsRead as () => number)() : -127;
      }
      getTempFByIndex(i: number) {
        const c = this.getTempCByIndex(i);
        return c === -127 ? -196.6 : c * 1.8 + 32;
      }
      getAddress() {
        return this.devs().length > 0;
      }
      toFahrenheit(c: number) {
        return c * 1.8 + 32;
      }
    },
  );

  // ---------------------------------------------------------------- TM1637
  const DIGITS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71];
  cls(
    "TM1637Display",
    class TM1637Display {
      segs = [0, 0, 0, 0];
      bright = 7;
      on = true;
      constructor(
        public clk: number,
        public dio: number,
      ) {}
      private send() {
        const r = R();
        const dioPin = r.gpioPin.get(this.dio);
        if (!dioPin) return;
        const dioNet = r.sim.netId(r.inst.id, dioPin);
        for (const d of devsOn(this.clk, "CLK", "tmUpdate")) {
          if (r.sim.netId(d.id, "DIO") !== dioNet) continue;
          (d.model.tmUpdate as (s: number[], b: number, on: boolean) => void)([...this.segs], this.bright, this.on);
        }
      }
      setBrightness(b: number, on = true) {
        this.bright = b & 7;
        this.on = on;
        this.send();
      }
      setSegments(s: number[], len = 4, pos = 0) {
        for (let i = 0; i < len && pos + i < 4; i++) this.segs[pos + i] = s[i] ?? 0;
        this.send();
      }
      clear() {
        this.segs = [0, 0, 0, 0];
        this.send();
      }
      encodeDigit(d: number) {
        return DIGITS[d & 15];
      }
      showNumberDec(n: number, lz = false, len = 4, pos = 0) {
        this.showNumberDecEx(n, 0, lz, len, pos);
      }
      showNumberDecEx(n: number, dots = 0, lz = false, len = 4, pos = 0) {
        this.showNumberBase(n < 0 ? -10 : 10, Math.abs(Math.trunc(n)), dots, lz, len, pos, n < 0);
      }
      showNumberHexEx(n: number, dots = 0, lz = false, len = 4, pos = 0) {
        this.showNumberBase(16, n >>> 0, dots, lz, len, pos, false);
      }
      private showNumberBase(base: number, num: number, dots: number, lz: boolean, len: number, pos: number, neg: boolean) {
        const b = Math.abs(base);
        const digits: number[] = new Array(len).fill(0);
        if (num === 0 && !lz) {
          for (let i = 0; i < len - 1; i++) digits[i] = 0;
          digits[len - 1] = DIGITS[0];
        } else {
          for (let i = len - 1; i >= 0; i--) {
            const d = num % b;
            if (d === 0 && num === 0 && !lz) digits[i] = 0;
            else digits[i] = DIGITS[d];
            if (d === 0 && num === 0 && neg) {
              digits[i] = 0x40;
              neg = false;
            }
            num = Math.floor(num / b);
          }
        }
        for (let i = 0; i < len; i++) {
          digits[i] |= dots & 0x80;
          dots <<= 1;
        }
        this.setSegments(digits, len, pos);
      }
    },
  );

  // --------------------------------------------------------------- Stepper
  cls(
    "Stepper",
    class Stepper {
      stepNo = 0;
      delayUs = 1e6;
      pins: number[];
      constructor(
        public steps: number,
        p1: number,
        p2: number,
        p3?: number,
        p4?: number,
      ) {
        this.pins = [p1, p2, p3, p4].filter((p) => p !== undefined) as number[];
        for (const p of this.pins) {
          const st = R().state(p);
          st.mode = "out";
        }
      }
      setSpeed(rpm: number) {
        this.delayUs = (60 * 1e6) / this.steps / Math.max(0.01, rpm);
        if (rpm > 15 && this.steps >= 2000)
          R().hint("stepper-fast", `Stepper speed ${rpm} RPM: a 28BYJ-48 tops out around 15 RPM at 5 V — faster settings make it stall and buzz.`, "info");
      }
      private stepMotor(s: number) {
        const seq4 = [
          [1, 0, 1, 0],
          [0, 1, 1, 0],
          [0, 1, 0, 1],
          [1, 0, 0, 1],
        ];
        const seq2 = [
          [0, 1],
          [1, 1],
          [1, 0],
          [0, 0],
        ];
        const row = this.pins.length === 4 ? seq4[s] : seq2[s];
        R().writePins(this.pins.map((p, i) => [p, row[i]] as [number, number]));
      }
      async step(n: number) {
        const r = R();
        const total = Math.abs(Math.trunc(n));
        const dir = n > 0 ? 1 : -1;
        const t0 = performance.now();
        let done = 0;
        while (done < total) {
          check();
          const target = Math.min(total, Math.floor(((performance.now() - t0) * 1000) / this.delayUs) + 1);
          while (done < target) {
            this.stepNo = (this.stepNo + dir + this.steps) % this.steps;
            this.stepMotor(this.stepNo % 4);
            done++;
          }
          if (done < total) await r.sleep(Math.max(1, Math.min(20, this.delayUs / 1000)));
        }
        r.markYield();
      }
    },
  );

  // ------------------------------------------------------------ TinyGPS++
  cls(
    "TinyGPSPlus",
    class TinyGPSPlus {
      private line = "";
      private chars = 0;
      private fixes = 0;
      private failed = 0;
      private passed = 0;
      private _lat = 0;
      private _lng = 0;
      private _valid = false;
      private _upd = false;
      private _alt = 0;
      private _sats = 0;
      private _hdop = 0;
      private _spd = 0;
      private _crs = 0;
      private _time = { h: 0, m: 0, s: 0, cs: 0, valid: false };
      private _date = { d: 0, mo: 0, y: 0, valid: false };
      location = {
        isValid: () => this._valid,
        isUpdated: () => {
          const u = this._upd;
          this._upd = false;
          return u;
        },
        lat: () => this._lat,
        lng: () => this._lng,
        age: () => 120,
      };
      altitude = { isValid: () => this._valid, meters: () => this._alt, feet: () => this._alt * 3.28084, kilometers: () => this._alt / 1000 };
      satellites = { isValid: () => true, value: () => this._sats };
      hdop = { isValid: () => true, hdop: () => this._hdop, value: () => Math.round(this._hdop * 100) };
      speed = { isValid: () => this._valid, kmph: () => this._spd * 1.852, mph: () => this._spd * 1.15078, mps: () => this._spd * 0.514444, knots: () => this._spd };
      course = { isValid: () => this._valid, deg: () => this._crs };
      time = {
        isValid: () => this._time.valid,
        hour: () => this._time.h,
        minute: () => this._time.m,
        second: () => this._time.s,
        centisecond: () => this._time.cs,
        value: () => this._time.h * 1000000 + this._time.m * 10000 + this._time.s * 100,
      };
      date = { isValid: () => this._date.valid, day: () => this._date.d, month: () => this._date.mo, year: () => this._date.y, value: () => this._date.d * 10000 + this._date.mo * 100 + (this._date.y % 100) };
      encode(c: any) {
        const ch = typeof c === "number" ? String.fromCharCode(c) : String(c);
        this.chars++;
        if (ch === "\n") {
          const ok = this.parse(this.line.trim());
          this.line = "";
          return ok;
        }
        if (ch === "$") this.line = "";
        this.line += ch;
        return false;
      }
      private parse(s: string) {
        const m = s.match(/^\$([A-Z]{5}),(.*)\*([0-9A-F]{2})$/);
        if (!m) return false;
        let x = 0;
        const body = s.slice(1, s.indexOf("*"));
        for (const ch of body) x ^= ch.charCodeAt(0);
        if (x !== parseInt(m[3], 16)) {
          this.failed++;
          return false;
        }
        this.passed++;
        const f = m[2].split(",");
        const deg = (v: string, h: string, dd: number) => {
          if (!v) return 0;
          const d = Number(v.slice(0, dd));
          const mins = Number(v.slice(dd));
          const val = d + mins / 60;
          return h === "S" || h === "W" ? -val : val;
        };
        const tm = (v: string) => {
          if (v.length >= 6) this._time = { h: +v.slice(0, 2), m: +v.slice(2, 4), s: +v.slice(4, 6), cs: Math.round(+(v.slice(6) || 0) * 100), valid: true };
        };
        const type = m[1].slice(2);
        if (type === "GGA") {
          tm(f[0]);
          const q = Number(f[5]);
          this._sats = Number(f[6]) || 0;
          this._hdop = Number(f[7]) || 0;
          if (q > 0) {
            this._lat = deg(f[1], f[2], 2);
            this._lng = deg(f[3], f[4], 3);
            this._alt = Number(f[8]) || 0;
            this._valid = true;
            this._upd = true;
            this.fixes++;
          }
        } else if (type === "RMC") {
          tm(f[0]);
          if (f[1] === "A") {
            this._lat = deg(f[2], f[3], 2);
            this._lng = deg(f[4], f[5], 3);
            this._spd = Number(f[6]) || 0;
            this._crs = Number(f[7]) || 0;
            this._valid = true;
            this._upd = true;
            this.fixes++;
          }
          if (f[8]?.length === 6) this._date = { d: +f[8].slice(0, 2), mo: +f[8].slice(2, 4), y: 2000 + +f[8].slice(4, 6), valid: true };
        }
        return true;
      }
      charsProcessed() {
        return this.chars;
      }
      sentencesWithFix() {
        return this.fixes;
      }
      failedChecksum() {
        return this.failed;
      }
      passedChecksum() {
        return this.passed;
      }
      static distanceBetween(a1: number, o1: number, a2: number, o2: number) {
        const R = 6372795;
        const r = Math.PI / 180;
        const dl = (o1 - o2) * r;
        const p1 = a1 * r;
        const p2 = a2 * r;
        const d = Math.acos(Math.min(1, Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(dl)));
        return d * R;
      }
      static courseTo(a1: number, o1: number, a2: number, o2: number) {
        const r = Math.PI / 180;
        const dl = (o2 - o1) * r;
        const y = Math.sin(dl) * Math.cos(a2 * r);
        const x = Math.cos(a1 * r) * Math.sin(a2 * r) - Math.sin(a1 * r) * Math.cos(a2 * r) * Math.cos(dl);
        return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
      }
      static cardinal(c: number) {
        const d = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
        return d[Math.round(c / 22.5) % 16];
      }
    },
  );

  // ---------------------------------------------------------------- Keypad
  api.NO_KEY = "";
  api.makeKeymap = (k: unknown) => k;
  api.IDLE = 0;
  api.PRESSED = 1;
  api.HOLD = 2;
  api.RELEASED = 3;
  cls(
    "Keypad",
    class Keypad {
      last = "";
      lastScan = -100;
      state = 0;
      debounce = 10;
      constructor(
        public map: string[][],
        public rows: number[],
        public cols: number[],
        public nr: number,
        public nc: number,
      ) {
        for (const r of rows.slice(0, nr)) api.pinMode(r, MODE.INPUT_PULLUP);
      }
      private scan(): string {
        let found = "";
        for (let c = 0; c < this.nc; c++) {
          const cp = this.cols[c];
          api.pinMode(cp, MODE.OUTPUT);
          api.digitalWrite(cp, 0);
          for (let r = 0; r < this.nr; r++) if (R().readLevel(this.rows[r], false) === 0) found = chr(this.map[r]?.[c] ?? "");
          api.pinMode(cp, MODE.INPUT);
        }
        return found;
      }
      getKey() {
        const t = now();
        if (t - this.lastScan < this.debounce) return "";
        this.lastScan = t;
        const k = this.scan();
        if (k && k !== this.last) {
          this.last = k;
          this.state = 1;
          return k;
        }
        if (!k) {
          if (this.last) this.state = 3;
          this.last = "";
        }
        return "";
      }
      getState() {
        return this.state;
      }
      isPressed(k: string) {
        return this.last === k;
      }
      setDebounceTime(ms: number) {
        this.debounce = ms;
      }
      setHoldTime() {}
      addEventListener() {}
    },
  );

  // ------------------------------------------------------------ EEPROM
  const eeKey = rt ? `learniot-eeprom-${rt.inst.id}` : "";
  const eeLoad = (): Record<string, any> => {
    try {
      return JSON.parse(localStorage.getItem(eeKey) || "{}");
    } catch {
      return {};
    }
  };
  const eeSave = (d: Record<string, any>) => {
    try {
      localStorage.setItem(eeKey, JSON.stringify(d));
    } catch {
      /* ignore */
    }
  };
  api.EEPROM = {
    begin: () => true,
    end: () => {},
    length: () => (fam === "avr" ? 1024 : 4096),
    read: (a: number) => {
      const v = eeLoad()[a];
      return typeof v === "number" ? v & 255 : 255;
    },
    write: (a: number, v: number) => {
      const d = eeLoad();
      d[a] = v & 255;
      eeSave(d);
    },
    update: (a: number, v: number) => api.EEPROM.write(a, v),
    put: (a: number, v: any) => {
      const d = eeLoad();
      d["p" + a] = v;
      eeSave(d);
      return v;
    },
    get: (a: number, dflt: any) => {
      const v = eeLoad()["p" + a];
      return v === undefined ? dflt : v;
    },
    commit: () => true,
  };

  // ----------------------------------------------------------- ESP / WiFi
  if (isEsp) {
    const mac = rt ? "24:0A:C4:" + [0, 1, 2].map((i) => hex2((rt.inst.id.charCodeAt(i) * 37) & 255)).join(":") : "24:0A:C4:00:00:00";
    const wifi = { status: fam === "esp32" ? 255 : 7, ssid: "", connectAt: 0, ip: "0.0.0.0", mode: 1 };
    const WL = { WL_NO_SHIELD: 255, WL_IDLE_STATUS: 0, WL_NO_SSID_AVAIL: 1, WL_SCAN_COMPLETED: 2, WL_CONNECTED: 3, WL_CONNECT_FAILED: 4, WL_CONNECTION_LOST: 5, WL_DISCONNECTED: 6 };
    Object.assign(api, WL, { WIFI_STA: 1, WIFI_AP: 2, WIFI_AP_STA: 3, WIFI_OFF: 0, WIFI_MODE_STA: 1, WIFI_MODE_AP: 2 });
    const update = () => {
      if (wifi.connectAt && now() >= wifi.connectAt && wifi.status !== 3) {
        wifi.status = 3;
        wifi.ip = `192.168.1.${100 + ((R().inst.id.charCodeAt(1) * 7) % 120)}`;
        wifi.connectAt = 0;
        blog(`[WiFi] Connected to "${wifi.ssid}" · IP ${wifi.ip} · RSSI ${Math.round(-52 - Math.random() * 10)} dBm`, "evt");
        if (fam === "esp32" && R().serial.begun) {
          /* core debug level 0: silent */
        }
      }
    };
    api.WiFi = {
      mode: (m: number) => {
        wifi.mode = m;
        if (m && rt) rt.wifiOn = true;
        return true;
      },
      begin: (ssid: string, _pass?: string) => {
        void _pass;
        const r = R();
        r.wifiOn = true;
        wifi.ssid = String(ssid ?? "");
        wifi.status = 6;
        wifi.connectAt = now() + 1400 + Math.random() * 1800;
        blog(`[WiFi] Connecting to "${wifi.ssid}" (802.11 b/g/n, WPA2)…`, "tx");
        return wifi.status;
      },
      status: () => {
        update();
        return wifi.status;
      },
      isConnected: () => {
        update();
        return wifi.status === 3;
      },
      localIP: () => {
        update();
        return wifi.ip;
      },
      gatewayIP: () => "192.168.1.1",
      subnetMask: () => "255.255.255.0",
      dnsIP: () => "192.168.1.1",
      macAddress: () => mac,
      RSSI: () => (wifi.status === 3 ? Math.round(-50 - Math.random() * 14) : 0),
      SSID: (i?: number) => (i === undefined ? wifi.ssid : ["HomeWiFi", "Neighbor_5G", "CoffeeShop_Guest", "IoT-Lab"][i] ?? ""),
      BSSIDstr: () => "A4:2B:B0:11:22:33",
      channel: () => 6,
      disconnect: () => {
        wifi.status = 6;
        blog(`[WiFi] Disconnected`, "evt");
        return true;
      },
      reconnect: () => true,
      setHostname: () => true,
      getHostname: () => (fam === "esp32" ? "esp32-" + mac.slice(-5).replace(":", "") : "ESP-" + mac.slice(-5).replace(":", "")),
      setAutoReconnect: () => {},
      persistent: () => {},
      setSleep: () => {},
      config: () => true,
      scanNetworks: () => 4,
      encryptionType: () => 3,
      softAP: (ssid: string) => {
        if (rt) rt.wifiOn = true;
        blog(`[WiFi] Access point "${ssid}" started at 192.168.4.1`, "evt");
        return true;
      },
      softAPIP: () => "192.168.4.1",
      softAPgetStationNum: () => 0,
    };
    cls(
      "WiFiClient",
      class WiFiClient {
        connected() {
          return wifi.status === 3;
        }
        connect(host: string, port: number) {
          blog(`TCP connect ${host}:${port} ${wifi.status === 3 ? "✓" : "✗ (no Wi-Fi)"}`, "tx");
          return wifi.status === 3 ? 1 : 0;
        }
        print(s: any) {
          blog(`TCP → ${printValue(s)}`, "tx");
        }
        println(s: any) {
          blog(`TCP → ${printValue(s)}`, "tx");
        }
        available() {
          return 0;
        }
        read() {
          return -1;
        }
        stop() {}
        setInsecure() {}
        setCACert() {}
      },
    );
    api.WiFiClientSecure = api.WiFiClient;
    classes.push("WiFiClientSecure");
    cls(
      "HTTPClient",
      class HTTPClient {
        url = "";
        body = "";
        code = 0;
        begin(a: any, b?: any) {
          this.url = String(typeof a === "string" ? a : b);
          return true;
        }
        addHeader() {}
        setTimeout() {}
        private req(method: string, payload?: string) {
          update();
          if (wifi.status !== 3) {
            this.code = -1;
            blog(`HTTP ${method} ${this.url} ✗ connection refused (Wi-Fi not connected)`, "err");
            return -1;
          }
          this.code = method === "POST" ? 201 : 200;
          const u = this.url.toLowerCase();
          if (u.includes("weather"))
            this.body = JSON.stringify({ temp: +(18 + Math.random() * 8).toFixed(1), humidity: Math.round(40 + Math.random() * 30), conditions: "partly cloudy" });
          else if (u.includes("time")) this.body = JSON.stringify({ unixtime: Math.floor(Date.now() / 1000) });
          else this.body = JSON.stringify({ ok: true, received: payload ?? null });
          blog(`HTTP ${method} ${this.url}${payload ? ` · body ${payload.length} B` : ""} → ${this.code} (simulated server, ${this.body.length} B)`, "tx");
          return this.code;
        }
        GET() {
          return this.req("GET");
        }
        POST(p: any) {
          return this.req("POST", printValue(p));
        }
        PUT(p: any) {
          return this.req("PUT", printValue(p));
        }
        getString() {
          return this.body;
        }
        getSize() {
          return this.body.length;
        }
        end() {}
        errorToString(c: number) {
          return c === -1 ? "connection refused" : "error " + c;
        }
      },
    );
    api.HTTP_CODE_OK = 200;
    // MQTT (PubSubClient) with a built-in local broker
    cls(
      "PubSubClient",
      class PubSubClient {
        host = "";
        port = 1883;
        cb: ((t: string, p: number[], l: number) => unknown) | null = null;
        subs: string[] = [];
        queue: [string, string][] = [];
        ok = false;
        constructor(_c?: unknown) {
          void _c;
        }
        setServer(h: string, p = 1883) {
          this.host = String(h);
          this.port = p;
          return this;
        }
        setCallback(cb: (t: string, p: number[], l: number) => unknown) {
          this.cb = cb;
          return this;
        }
        setBufferSize() {
          return true;
        }
        setKeepAlive() {
          return this;
        }
        connect(id: string) {
          update();
          this.ok = wifi.status === 3;
          blog(`MQTT CONNECT ${this.host}:${this.port} client="${id}" → ${this.ok ? "CONNACK 0 (accepted)" : "failed (no network)"}`, this.ok ? "tx" : "err");
          return this.ok;
        }
        connected() {
          return this.ok && wifi.status === 3;
        }
        state() {
          return this.connected() ? 0 : -2;
        }
        disconnect() {
          this.ok = false;
        }
        private match(f: string, t: string) {
          const fp = f.split("/");
          const tp = t.split("/");
          for (let i = 0; i < fp.length; i++) {
            if (fp[i] === "#") return true;
            if (fp[i] !== "+" && fp[i] !== tp[i]) return false;
          }
          return fp.length === tp.length;
        }
        publish(t: string, p: any, retained = false) {
          if (!this.connected()) return false;
          const payload = printValue(p);
          blog(`MQTT PUBLISH ${t}${retained ? " [retained]" : ""} → ${payload}`, "tx");
          if (this.subs.some((s) => this.match(s, t))) this.queue.push([t, payload]);
          return true;
        }
        subscribe(t: string) {
          if (!this.connected()) return false;
          this.subs.push(String(t));
          blog(`MQTT SUBSCRIBE ${t} → SUBACK`, "tx");
          return true;
        }
        unsubscribe(t: string) {
          this.subs = this.subs.filter((s) => s !== t);
          return true;
        }
        loop() {
          while (this.queue.length && this.cb) {
            const [t, p] = this.queue.shift()!;
            blog(`MQTT ◀ ${t}: ${p}`, "rx");
            const r = this.cb(t, [...p].map((c) => c.charCodeAt(0)), p.length) as Promise<unknown> | undefined;
            r?.catch?.(() => {});
          }
          return this.connected();
        }
      },
    );
    api.ESP = {
      getFreeHeap: () => (fam === "esp32" ? 290000 : 45000) - Math.round(Math.random() * 3000),
      getHeapSize: () => 327680,
      getMinFreeHeap: () => 260000,
      getChipModel: () => (fam === "esp32" ? "ESP32-D0WDQ6" : "ESP8266EX"),
      getChipRevision: () => 1,
      getChipCores: () => (fam === "esp32" ? 2 : 1),
      getCpuFreqMHz: () => (fam === "esp32" ? 240 : 80),
      getFlashChipSize: () => 4194304,
      getSketchSize: () => 263184,
      getFreeSketchSpace: () => 1048576,
      getEfuseMac: () => 0x240ac4000000 + ((rt?.inst.id.charCodeAt(0) ?? 0) << 8),
      getChipId: () => 0x00a1b2c3,
      getSdkVersion: () => (fam === "esp32" ? "v4.4.7" : "2.2.2-dev"),
      restart: () => {
        R().restart("SW_CPU_RESET");
        throw new Error("__stopped__");
      },
      reset: () => api.ESP.restart(),
      deepSleep: (us: number) => {
        blog(`Entering deep sleep for ${(us / 1e6).toFixed(1)} s (~20 µA)`, "evt");
        R().restart("DEEPSLEEP_RESET", us / 1000);
        throw new Error("__stopped__");
      },
    };
    if (fam === "esp32") {
      let wakeUs = 0;
      Object.assign(api, {
        esp_sleep_enable_timer_wakeup: (us: number) => {
          wakeUs = us;
          return 0;
        },
        esp_sleep_enable_ext0_wakeup: () => 0,
        esp_deep_sleep_start: () => {
          blog(`Entering deep sleep${wakeUs ? ` for ${(wakeUs / 1e6).toFixed(1)} s` : " (no wake-up source!)"} · ~10 µA`, "evt");
          if (wakeUs) R().restart("DEEPSLEEP_RESET", wakeUs / 1000);
          else {
            R().alive = false;
            R().gen++;
          }
          throw new Error("__stopped__");
        },
        esp_random: () => (Math.random() * 0xffffffff) >>> 0,
        esp_restart: () => api.ESP.restart(),
        esp_sleep_get_wakeup_cause: () => 0,
        esp_light_sleep_start: () => 0,
      });
      cls(
        "Preferences",
        class Preferences {
          ns = "";
          private key(k: string) {
            return `learniot-prefs-${rt?.inst.id}-${this.ns}-${k}`;
          }
          begin(ns: string) {
            this.ns = ns;
            return true;
          }
          end() {}
          clear() {
            return true;
          }
          remove(k: string) {
            localStorage.removeItem(this.key(k));
            return true;
          }
          isKey(k: string) {
            return localStorage.getItem(this.key(k)) !== null;
          }
          private put(k: string, v: any) {
            localStorage.setItem(this.key(k), JSON.stringify(v));
            return 1;
          }
          private get(k: string, d: any) {
            const v = localStorage.getItem(this.key(k));
            return v === null ? d : JSON.parse(v);
          }
          putInt(k: string, v: number) {
            return this.put(k, v);
          }
          getInt(k: string, d = 0) {
            return this.get(k, d);
          }
          putUInt(k: string, v: number) {
            return this.put(k, v);
          }
          getUInt(k: string, d = 0) {
            return this.get(k, d);
          }
          putLong(k: string, v: number) {
            return this.put(k, v);
          }
          getLong(k: string, d = 0) {
            return this.get(k, d);
          }
          putFloat(k: string, v: number) {
            return this.put(k, v);
          }
          getFloat(k: string, d = 0) {
            return this.get(k, d);
          }
          putBool(k: string, v: boolean) {
            return this.put(k, v);
          }
          getBool(k: string, d = false) {
            return this.get(k, d);
          }
          putString(k: string, v: string) {
            return this.put(k, v);
          }
          getString(k: string, d = "") {
            return this.get(k, d);
          }
        },
      );
    }
  }

  return { api, classes };
}

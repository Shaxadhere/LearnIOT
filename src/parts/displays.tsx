import type { DeviceModel, ModelCtx, PartDef } from "@/lib/types";
import { glyph } from "@/lib/sim/font5x7";
import { Hole, Pcb, PinPad, Smd, SmdLed, Txt } from "./svg";
import { power, throttle } from "./kit";

const hex = (n: number) => n.toString(16).toUpperCase().padStart(2, "0");

// ======================================================== HD44780 + PCF8574
/** HD44780 character ROM (A00) differences from ASCII */
function hdGlyph(code: number, cg: number[]): number[] | "cg" {
  if (code < 16) return "cg";
  if (code === 0x5c) return [0x15, 0x16, 0x7c, 0x16, 0x15]; // ¥
  if (code === 0x7e) return [0x08, 0x08, 0x2a, 0x1c, 0x08]; // →
  if (code === 0x7f) return [0x08, 0x1c, 0x2a, 0x08, 0x08]; // ←
  if (code === 0xdf) return [0x00, 0x07, 0x05, 0x07, 0x00]; // °
  if (code === 0xff) return [0x7f, 0x7f, 0x7f, 0x7f, 0x7f];
  if (code >= 32 && code <= 126) return glyph(code);
  void cg;
  return [0x00, 0x00, 0x00, 0x00, 0x00];
}

function lcdModel(cols: number, rows: number) {
  return (ctx: ModelCtx): DeviceModel => {
    const ddram = new Array(128).fill(32);
    let cg: number[] = [];
    let ac = 0;
    let cgMode = false;
    let inc = true;
    let shiftOnWrite = false;
    let on = false;
    let cursor = false;
    let blink = false;
    let shift = 0;
    let init = false;
    let bl = false;
    let powered = false;
    let pending = "";
    let pendingAt = 0;
    let dirty = false;
    const log = throttle(ctx, 120);
    const reset = () => {
      ddram.fill(32);
      cg = Array.from({ length: 64 }, () => Math.floor(Math.random() * 32));
      ac = 0;
      cgMode = false;
      inc = true;
      shiftOnWrite = false;
      on = false;
      cursor = false;
      blink = false;
      shift = 0;
      init = false;
      bl = false;
      pending = "";
    };
    reset();
    const emit = () => {
      const rowBase = [0x00, 0x40, 0x14, 0x54];
      const cells: number[][] = [];
      for (let r = 0; r < rows; r++) {
        const line: number[] = [];
        for (let c = 0; c < cols; c++) {
          const base = rowBase[r];
          const lineStart = base >= 0x40 ? 0x40 : 0;
          const off = (((base - lineStart + c + shift) % 40) + 40) % 40;
          line.push(ddram[lineStart + off]);
        }
        cells.push(line);
      }
      let cur: [number, number] | null = null;
      if (cursor || blink) {
        for (let r = 0; r < rows; r++) {
          const base = rowBase[r];
          const lineStart = base >= 0x40 ? 0x40 : 0;
          const off = (((ac - lineStart - shift) % 40) + 40) % 40;
          const c = off - (base - lineStart);
          if ((ac >= 0x40) === lineStart >= 0x40 && c >= 0 && c < cols) cur = [r, c];
        }
      }
      ctx.vis({ cells, cg: [...cg], on, init, bl, cur, blink, cursor, powered, vcc: ctx.supply(), blinkOn: Math.floor(ctx.now() / 500) % 2 === 0 });
      dirty = false;
    };
    const flushText = () => {
      if (pending) {
        log("txt", `I²C 0x${hex(addr())} ◀ "${pending.replace(/[\x00-\x1f]/g, "·")}" (${pending.length} chars = ${pending.length * 6} I²C bytes)`, "rx", true);
        pending = "";
      }
    };
    const addr = () => Number(ctx.prop("addr")) || 0x27;
    const step = () => {
      if (inc) ac = ac === 0x27 ? 0x40 : ac === 0x67 ? 0x00 : ac + 1;
      else ac = ac === 0x00 ? 0x67 : ac === 0x40 ? 0x27 : ac - 1;
    };
    const cmdName = (b: number) =>
      b & 0x80 ? `set DDRAM addr 0x${hex(b & 0x7f)}` : b & 0x40 ? `set CGRAM addr 0x${hex(b & 0x3f)}` : b & 0x20 ? "function set" : b & 0x10 ? "shift" : b & 0x08 ? `display ${b & 4 ? "on" : "off"}, cursor ${b & 2 ? "on" : "off"}, blink ${b & 1 ? "on" : "off"}` : b & 0x04 ? "entry mode" : b & 0x02 ? "home" : "clear";
    return {
      start() {
        reset();
        powered = false;
      },
      onChange() {
        const p = power(ctx, [4.5, 5.5]);
        if (p.ok && !powered) reset();
        if (p.low) ctx.problem("power", `The LCD is a 5 V part: at ${p.v.toFixed(1)} V the contrast is too low to read. Power it from 5V/VIN (I²C lines can stay at 3.3 V).`, "warn");
        powered = p.ok;
        emit();
      },
      i2cAddr: () => (powered ? addr() : null),
      i2cWrite: (bytes: number[]) => log("raw", `I²C 0x${hex(addr())} ◀ ${bytes.map(hex).join(" ")} (raw PCF8574 write)`, "rx"),
      i2cRead: () => [0xff],
      lcdBacklight: (b: boolean) => {
        if (!powered) return;
        bl = b;
        ctx.log(`backlight ${b ? "ON" : "OFF"} (PCF8574 P3)`, "rx");
        emit();
      },
      lcd: (b: number, rs: number) => {
        if (!powered) return;
        if (rs === 0) {
          flushText();
          if (b & 0x80) {
            ac = b & 0x7f;
            cgMode = false;
          } else if (b & 0x40) {
            ac = b & 0x3f;
            cgMode = true;
          } else if (b & 0x20) init = true;
          else if (b & 0x10) {
            if (b & 0x08) shift += b & 0x04 ? -1 : 1;
            else step();
          } else if (b & 0x08) {
            on = !!(b & 4);
            cursor = !!(b & 2);
            blink = !!(b & 1);
          } else if (b & 0x04) {
            inc = !!(b & 2);
            shiftOnWrite = !!(b & 1);
          } else if (b & 0x02) {
            ac = 0;
            shift = 0;
            cgMode = false;
          } else if (b & 0x01) {
            ddram.fill(32);
            ac = 0;
            shift = 0;
            inc = true;
            cgMode = false;
          }
          log("cmd" + (b & 0xf0), `I²C 0x${hex(addr())} ◀ CMD 0x${hex(b)} (${cmdName(b)})`, "rx");
        } else {
          if (cgMode) {
            cg[ac & 0x3f] = b & 0x1f;
            ac = (ac + 1) & 0x3f;
          } else {
            ddram[ac] = b;
            step();
            if (shiftOnWrite) shift += inc ? 1 : -1;
            pending += String.fromCharCode(b);
            pendingAt = ctx.now();
          }
        }
        dirty = true;
      },
      tick() {
        if (blink && Math.floor(ctx.now() / 500) % 2 !== Math.floor((ctx.now() - 10) / 500) % 2) dirty = true;
        if (dirty) emit();
        if (pending && ctx.now() - pendingAt > 40) flushText();
      },
    };
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function LcdView({ cols, rows, vis, color, contrast }: { cols: number; rows: number; vis: Record<string, any>; color: string; contrast: number }) {
  const blue = color === "blue";
  const px = 1.45;
  const cw = px * 5 + 1.6;
  const ch = px * 8 + 2.4;
  const W = cols * cw + 6;
  const H = rows * ch + 6;
  const powered = !!vis.powered;
  const bl = powered && vis.bl;
  const bg = blue ? (bl ? "#2f5bff" : "#1a2a66") : bl ? "#a8d93c" : "#5c6b2a";
  const vccFactor = Math.max(0, Math.min(1, ((vis.vcc ?? 5) - 3.2) / 1.5));
  const ink = blue ? `rgba(235,245,255,${(0.35 + 0.65 * (contrast / 100)) * vccFactor})` : `rgba(20,30,10,${(0.35 + 0.65 * (contrast / 100)) * vccFactor})`;
  const ghost = blue ? `rgba(255,255,255,${0.04 + contrast / 1400})` : `rgba(0,0,0,${0.04 + contrast / 1400})`;
  let lit = "";
  let dim = "";
  const blinkOn = !!vis.blinkOn;
  const cells: number[][] = vis.cells ?? [];
  const cg: number[] = vis.cg ?? [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const x0 = 3 + c * cw;
      const y0 = 3 + r * ch;
      let pattern: number[] | null = null; // 8 rows of 5 bits
      if (powered && !vis.init && r === 0) pattern = new Array(8).fill(0x1f);
      else if (powered && vis.on) {
        const code = cells[r]?.[c] ?? 32;
        const g = hdGlyph(code, cg);
        if (g === "cg") {
          const base = (code & 7) * 8;
          pattern = cg.slice(base, base + 8);
        } else {
          pattern = Array.from({ length: 8 }, (_, row) => {
            let bits = 0;
            for (let col = 0; col < 5; col++) if ((g[col] >> row) & 1) bits |= 1 << (4 - col);
            return bits;
          });
        }
        if (vis.cur && vis.cur[0] === r && vis.cur[1] === c) {
          if (vis.cursor) pattern = [...pattern.slice(0, 7), 0x1f];
          if (vis.blink && blinkOn) pattern = new Array(8).fill(0x1f);
        }
      }
      for (let row = 0; row < 8; row++)
        for (let col = 0; col < 5; col++) {
          const on = pattern ? (pattern[row] >> (4 - col)) & 1 : 0;
          const d = `M${(x0 + col * px).toFixed(2)} ${(y0 + row * px).toFixed(2)}h${(px - 0.22).toFixed(2)}v${(px - 0.22).toFixed(2)}h-${(px - 0.22).toFixed(2)}z`;
          if (on) lit += d;
          else dim += d;
        }
    }
  return (
    <g>
      <rect x={0} y={0} width={W} height={H} rx={1.5} fill={bg} />
      {bl && <rect x={0} y={0} width={W} height={H} rx={1.5} fill="#fff" opacity={0.08} />}
      <path d={dim} fill={ghost} />
      <path d={lit} fill={ink} />
    </g>
  );
}

function lcdDef(cols: number, rows: number): PartDef {
  const W = cols === 16 ? 320 : 390;
  const H = rows === 2 ? 140 : 200;
  const scale = cols === 16 ? 2.15 : 2.15;
  return {
    type: `lcd${cols}${rows === 2 ? "02" : "04"}-i2c`,
    name: `LCD ${cols}×${rows} (I²C)`,
    category: "displays",
    description: `HD44780 character LCD with a PCF8574 I²C backpack (4 wires). 5 V part. Use LiquidCrystal_I2C; call lcd.init() and lcd.backlight().`,
    w: W,
    h: H,
    pins: [
      { id: "GND", label: "GND", x: 0, y: H / 2 - 20, kind: "gnd" },
      { id: "VCC", label: "VCC", x: 0, y: H / 2 - 10, kind: "power", desc: "5 V" },
      { id: "SDA", label: "SDA", x: 0, y: H / 2, kind: "io", desc: "I²C data" },
      { id: "SCL", label: "SCL", x: 0, y: H / 2 + 10, kind: "in", desc: "I²C clock" },
    ],
    props: [
      { key: "addr", label: "I²C address", type: "select", group: "config", default: 0x27, options: [{ value: 0x27, label: "0x27 (PCF8574T)" }, { value: 0x3f, label: "0x3F (PCF8574AT)" }] },
      { key: "color", label: "Backlight", type: "select", group: "config", default: "blue", options: [{ value: "blue", label: "Blue / white text" }, { value: "green", label: "Yellow-green / dark text" }] },
      { key: "contrast", label: "Contrast pot", type: "slider", group: "config", default: 70, min: 0, max: 100, step: 1, unit: "%" },
    ],
    specs: { voltage: "5 V (4.5–5.5 V)", current: "≈ 25 mA (backlight on)", iface: "I²C via PCF8574 @0x27/0x3F" },
    i2c: [0x27, 0x3f],
    keywords: "lcd 1602 2004 character display i2c hd44780",
    render: ({ part, vis }) => {
      const glassW = cols * (1.45 * 5 + 1.6) + 6;
      const glassH = rows * (1.45 * 8 + 2.4) + 6;
      const gx = (W - glassW * scale) / 2 + 10;
      const gy = (H - glassH * scale) / 2;
      return (
        <g>
          <Pcb w={W} h={H} color="#1f7a3a" r={3} />
          {[
            [8, 8],
            [W - 8, 8],
            [8, H - 8],
            [W - 8, H - 8],
          ].map(([x, y]) => (
            <Hole key={`${x}${y}`} x={x} y={y} r={3.4} />
          ))}
          <rect x={gx - 12} y={gy - 12} width={glassW * scale + 24} height={glassH * scale + 24} rx={2} fill="#151515" />
          <g transform={`translate(${gx} ${gy}) scale(${scale})`}>
            <LcdView cols={cols} rows={rows} vis={vis} color={String(part.props.color)} contrast={Number(part.props.contrast ?? 70)} />
          </g>
          {/* I2C backpack */}
          <rect x={-4} y={H / 2 - 30} width={18} height={50} fill="#111" rx={1} />
          {["GND", "VCC", "SDA", "SCL"].map((l, i) => (
            <g key={l}>
              <PinPad x={0} y={H / 2 - 20 + i * 10} />
              <Txt x={9} y={H / 2 - 20 + i * 10} size={3.4} anchor="start">
                {l}
              </Txt>
            </g>
          ))}
          <SmdLed x={6} y={H / 2 + 26} on={vis.powered ? 1 : 0} color="#ff3b30" w={3} h={2} />
        </g>
      );
    },
    model: lcdModel(cols, rows),
  };
}

// ========================================================== SSD1306 OLED
const oled: PartDef = {
  type: "oled-ssd1306",
  name: "OLED 0.96″ SSD1306",
  category: "displays",
  description: "128×64 monochrome OLED, I²C address 0x3C. Draw into a buffer with Adafruit_SSD1306 / GFX, then call display() to send it.",
  w: 110,
  h: 110,
  pins: [
    { id: "GND", label: "GND", x: 40, y: 0, kind: "gnd" },
    { id: "VCC", label: "VCC", x: 50, y: 0, kind: "power", desc: "3.3–5 V (on-board regulator)" },
    { id: "SCL", label: "SCL", x: 60, y: 0, kind: "in" },
    { id: "SDA", label: "SDA", x: 70, y: 0, kind: "io" },
  ],
  props: [
    { key: "color", label: "Pixel color", type: "select", group: "config", default: "white", options: [{ value: "white", label: "White" }, { value: "blue", label: "Blue" }, { value: "yb", label: "Yellow top / blue" }] },
    { key: "addr", label: "I²C address", type: "select", group: "config", default: 0x3c, options: [{ value: 0x3c, label: "0x3C" }, { value: 0x3d, label: "0x3D" }] },
  ],
  specs: { voltage: "3.3–5 V", current: "≈ 20 mA (all pixels on)", iface: "I²C 400 kHz" },
  i2c: [0x3c],
  keywords: "oled ssd1306 display 128x64 i2c screen",
  render: ({ part, vis }) => {
    const fb: Uint8Array | number[] | undefined = vis.fb;
    const visible = vis.on && vis.cp && vis.powered;
    let d = "";
    let dy = "";
    if (fb && visible) {
      const inv = !!vis.inv;
      const all = !!vis.allOn;
      for (let page = 0; page < 8; page++)
        for (let x = 0; x < 128; x++) {
          const b = fb[page * 128 + x];
          for (let bit = 0; bit < 8; bit++) {
            let on = all || ((b >> bit) & 1) === 1;
            if (inv) on = !on;
            if (!on) continue;
            const y = page * 8 + bit;
            // A1 (segment remap) + C8 (COM scan reversed) is the normal orientation for these modules
            const X = vis.seg ? x : 127 - x;
            const fy = vis.com ? y : 63 - y;
            const seg = `M${X} ${fy}h1v1h-1z`;
            if (part.props.color === "yb" && fy < 16) dy += seg;
            else d += seg;
          }
        }
    }
    const col = part.props.color === "white" ? "#f4f9ff" : "#5ad0ff";
    const k = 0.72;
    const op = 0.55 + ((vis.contrast ?? 0xcf) / 255) * 0.45;
    return (
      <g>
        <Pcb w={110} h={110} color="#1d3f8f" r={3} />
        {[
          [7, 7],
          [103, 7],
          [7, 103],
          [103, 103],
        ].map(([x, y]) => (
          <Hole key={`${x}${y}`} x={x} y={y} r={3} />
        ))}
        {[40, 50, 60, 70].map((x, i) => (
          <g key={x}>
            <PinPad x={x} y={0} />
            <Txt x={x} y={8} size={3.6}>
              {["GND", "VCC", "SCL", "SDA"][i]}
            </Txt>
          </g>
        ))}
        <rect x={4} y={18} width={102} height={70} fill="#0b0b0b" rx={1} />
        <rect x={9} y={27} width={128 * k} height={64 * k} fill="#020202" />
        <g transform={`translate(9 27) scale(${k})`} opacity={op}>
          <path d={d} fill={col} />
          <path d={dy} fill="#ffd84a" />
        </g>
        <rect x={30} y={92} width={50} height={9} fill="#d4b26a" opacity={0.7} rx={1} />
        <Smd x={20} y={98} />
        <Smd x={90} y={98} />
      </g>
    );
  },
  model: (ctx) => {
    let gd = new Uint8Array(1024);
    let on = false;
    let cp = false;
    let inv = false;
    let allOn = false;
    let contrast = 0x7f;
    let seg = false;
    let com = false;
    let mode = 2;
    let c0 = 0;
    let c1 = 127;
    let p0 = 0;
    let p1 = 7;
    let col = 0;
    let page = 0;
    let powered = false;
    let frames = 0;
    const log = throttle(ctx, 800);
    const reset = () => {
      gd = new Uint8Array(1024);
      for (let i = 0; i < 1024; i++) gd[i] = Math.random() < 0.5 ? Math.floor(Math.random() * 256) : 0;
      on = false;
      cp = false;
      inv = false;
      allOn = false;
      contrast = 0x7f;
      seg = false;
      com = false;
      mode = 2;
      c0 = 0;
      c1 = 127;
      p0 = 0;
      p1 = 7;
      col = 0;
      page = 0;
    };
    const emit = () => ctx.vis({ fb: gd.slice(), on, cp, inv, allOn, contrast, seg, com, powered });
    const ARGS: Record<number, number> = { 0x81: 1, 0x8d: 1, 0x20: 1, 0x21: 2, 0x22: 2, 0xa8: 1, 0xd3: 1, 0xd5: 1, 0xd9: 1, 0xda: 1, 0xdb: 1, 0x26: 6, 0x27: 6, 0x29: 5, 0x2a: 5, 0xa3: 2 };
    const addr = () => Number(ctx.prop("addr")) || 0x3c;
    return {
      start() {
        reset();
        powered = false;
      },
      onChange() {
        const p = power(ctx, [3.0, 5.5]);
        if (p.ok && !powered) reset();
        powered = p.ok;
        emit();
      },
      i2cAddr: () => (powered ? addr() : null),
      i2cRead: () => [on ? 0x03 : 0x43],
      i2cWrite(bytes: number[]) {
        if (!powered || !bytes.length) return;
        const ctrl = bytes[0];
        const body = bytes.slice(1);
        if (ctrl & 0x40) {
          for (const b of body) {
            gd[page * 128 + col] = b;
            col++;
            if (col > c1) {
              col = c0;
              if (mode === 0) {
                page++;
                if (page > p1) page = p0;
              }
            }
          }
          frames++;
          log("data", `I²C 0x${hex(addr())} ◀ ${body.length} data bytes → GDDRAM (frame #${frames}, ≈${Math.round((body.length * 9 * 1000) / 400000)} ms @400 kHz)`, "rx");
          emit();
          return;
        }
        const names: string[] = [];
        for (let i = 0; i < body.length; i++) {
          const c = body[i];
          const n = ARGS[c] ?? 0;
          const a = body.slice(i + 1, i + 1 + n);
          i += n;
          if (c === 0xae) on = false;
          else if (c === 0xaf) on = true;
          else if (c === 0xa6) inv = false;
          else if (c === 0xa7) inv = true;
          else if (c === 0xa4) allOn = false;
          else if (c === 0xa5) allOn = true;
          else if (c === 0xa0) seg = false;
          else if (c === 0xa1) seg = true;
          else if (c === 0xc0) com = false;
          else if (c === 0xc8) com = true;
          else if (c === 0x81) contrast = a[0] ?? contrast;
          else if (c === 0x8d) cp = ((a[0] ?? 0) & 0x04) !== 0;
          else if (c === 0x20) mode = (a[0] ?? 2) & 3;
          else if (c === 0x21) {
            c0 = a[0] & 127;
            c1 = a[1] & 127;
            col = c0;
          } else if (c === 0x22) {
            p0 = a[0] & 7;
            p1 = a[1] & 7;
            page = p0;
          } else if (c >= 0xb0 && c <= 0xb7) page = c & 7;
          else if (c < 0x10) col = (col & 0xf0) | c;
          else if (c >= 0x10 && c < 0x20) col = ((c & 0x0f) << 4) | (col & 0x0f);
          names.push(hex(c) + (n ? "(" + a.map(hex).join(",") + ")" : ""));
        }
        log("cmd", `I²C 0x${hex(addr())} ◀ CMD ${names.join(" ")}${!cp && on ? "  ⚠ charge pump off → panel stays dark" : ""}`, "rx");
        emit();
      },
    } as DeviceModel;
  },
};

// ============================================================ TM1637
const SEGS: Record<string, string> = {
  a: "M4 0 h12 l-2 3 h-8 z",
  b: "M16.5 0.8 l1.8 2.2 l-1.2 9 l-2 1.5 l-1.5 -1.8 l1.1 -8.4 z",
  c: "M17 14.5 l1.3 1.6 l-1.2 9 l-2.2 1.8 l-1.4 -2.2 l1.1 -8.4 z",
  d: "M2.2 25.6 h8 l2 2.4 h-12 z",
  e: "M2 14.5 l1.5 1.8 l-1.1 8.4 l-2 1.8 l-1.3 -1.6 l1.2 -9 z",
  f: "M3 0.8 l1.5 1.8 l-1.1 8.4 l-2 1.8 l-1.3 -1.6 l1.2 -9 z",
  g: "M3 12.6 h11.5 l1.6 1.4 l-1.6 1.4 h-11.5 l-1.6 -1.4 z",
};
const tm1637: PartDef = {
  type: "tm1637",
  name: "4-Digit Display (TM1637)",
  category: "displays",
  description: "4-digit 7-segment LED display with a colon, driven by the TM1637 chip over a 2-wire (CLK/DIO) protocol. Use the TM1637Display library.",
  w: 170,
  h: 90,
  pins: [
    { id: "CLK", label: "CLK", x: 170, y: 20, kind: "in" },
    { id: "DIO", label: "DIO", x: 170, y: 30, kind: "io" },
    { id: "VCC", label: "VCC", x: 170, y: 40, kind: "power" },
    { id: "GND", label: "GND", x: 170, y: 50, kind: "gnd" },
  ],
  specs: { voltage: "3.3–5.5 V", current: "≈ 80 mA (all segments)", iface: "TM1637 2-wire (not I²C)" },
  keywords: "7 segment tm1637 display clock digits",
  render: ({ vis }) => {
    const segs: number[] = vis.segs ?? [0, 0, 0, 0];
    const lvl = vis.on && vis.powered ? 0.35 + (vis.bright ?? 7) / 10.5 : 0;
    return (
      <g>
        <Pcb w={160} h={90} color="#1f4fa8" r={3} />
        <Hole x={7} y={7} r={2.6} />
        <Hole x={153} y={83} r={2.6} />
        <rect x={10} y={12} width={140} height={66} fill="#1c1c1c" rx={1.5} />
        {segs.map((s, i) => {
          const x0 = 22 + i * 31 + (i >= 2 ? 8 : 0);
          return (
            <g key={i} transform={`translate(${x0} 22) scale(1.55) skewX(-6)`}>
              {(["a", "b", "c", "d", "e", "f", "g"] as const).map((k, bi) => {
                const lit = lvl > 0 && (s >> bi) & 1;
                return <path key={k} d={SEGS[k]} fill={lit ? "#ff2a1a" : "#2c2020"} opacity={lit ? lvl : 1} />;
              })}
            </g>
          );
        })}
        {(() => {
          const colon = lvl > 0 && segs[1] & 0x80;
          return (
            <g>
              {colon && <circle cx={84} cy={45} r={9} fill="#ff2a1a" opacity={0.3 * lvl} filter="url(#glow)" />}
              <circle cx={84} cy={36} r={2.4} fill={colon ? "#ff2a1a" : "#2c2020"} />
              <circle cx={84} cy={54} r={2.4} fill={colon ? "#ff2a1a" : "#2c2020"} />
            </g>
          );
        })()}
        {lvl > 0 && <rect x={10} y={12} width={140} height={66} fill="#ff2a1a" opacity={0.05 * lvl} filter="url(#glow)" />}
        <rect x={160} y={14} width={10} height={42} fill="#111" />
        {["CLK", "DIO", "VCC", "GND"].map((l, i) => (
          <g key={l}>
            <PinPad x={170} y={20 + i * 10} />
            <Txt x={164} y={20 + i * 10} size={3.4} anchor="end">
              {l}
            </Txt>
          </g>
        ))}
      </g>
    );
  },
  model: (ctx) => {
    let segs = [0, 0, 0, 0];
    let bright = 7;
    let on = false;
    let powered = false;
    const log = throttle(ctx, 150);
    return {
      start() {
        segs = [0, 0, 0, 0];
        on = false;
      },
      onChange() {
        const p = power(ctx, [3.0, 5.5]);
        powered = p.ok;
        if (!powered) on = false;
        ctx.vis({ segs, bright, on, powered });
      },
      tmUpdate(s: number[], b: number, o: boolean) {
        if (!powered) return;
        segs = s.slice(0, 4);
        bright = b;
        on = o;
        ctx.vis({ segs: [...segs], bright, on, powered });
        log("w", `◀ 0x40 (write, auto-inc) · 0xC0 [${segs.map(hex).join(" ")}] · 0x${hex(0x80 | (on ? 8 : 0) | (b & 7))} (display ${on ? "on" : "off"}, brightness ${b}/7)`, "rx");
      },
    };
  },
};

export const displays: PartDef[] = [lcdDef(16, 2), lcdDef(20, 4), oled, tm1637];

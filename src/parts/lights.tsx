import type { DeviceModel, ModelCtx, PartDef, RenderProps, Signal } from "@/lib/types";
import { Txt } from "./svg";
import { clamp, power, throttle } from "./kit";

// ------------------------------------------------------------------ helpers
const LED_COLORS: Record<string, { on: string; off: string; vf: number; label: string }> = {
  red: { on: "#ff2a1f", off: "#8e1d18", vf: 2.0, label: "Red" },
  green: { on: "#3dff4f", off: "#1d6a25", vf: 2.2, label: "Green" },
  blue: { on: "#3d8bff", off: "#1b3f80", vf: 3.0, label: "Blue" },
  yellow: { on: "#ffe53b", off: "#8a7a1d", vf: 2.1, label: "Yellow" },
  white: { on: "#ffffff", off: "#c9c9c4", vf: 3.0, label: "White" },
  orange: { on: "#ff8c1a", off: "#8a4a12", vf: 2.0, label: "Orange" },
};

/** Light output 0..1 for a diode given its two terminal signals */
export function diode(a: Signal, c: Signal, vf: number) {
  if (!Number.isFinite(a.v) || !Number.isFinite(c.v) || a.strength === 0 || c.strength === 0) return { i: 0, light: 0, reverse: false, direct: false, gpio: false };
  const vd = a.v - c.v;
  if (vd < vf - 0.25) return { i: 0, light: 0, reverse: vd < -1, direct: false, gpio: false };
  const r = (Number.isFinite(a.r) ? a.r : 0) + (Number.isFinite(c.r) ? c.r : 0) + 12;
  const i = Math.max(0, (vd - vf * 0.92) / r);
  let duty = 1;
  if (a.freq && a.duty !== undefined) duty = a.duty;
  else if (a.duty !== undefined) duty = a.duty;
  if (c.duty !== undefined && c.freq) duty *= 1 - c.duty;
  const light = clamp(Math.pow(Math.min(1.3, i / 0.016) * duty, 0.55), 0, 1);
  const direct = a.r + c.r < 5 && (a.kind === "supply" || c.kind === "supply");
  const gpio = a.kind === "gpio" || c.kind === "gpio";
  return { i: i * duty, iPeak: i, light, reverse: false, direct, gpio };
}

function ledModel(ctx: ModelCtx, pins: { a: string; c: string }, vfOf: () => number, key = "") {
  let burnt = false;
  let over = 0;
  let lastOn = false;
  const log = throttle(ctx, 400);
  return {
    eval() {
      if (burnt) return { light: 0, burnt: true };
      const d = diode(ctx.sig(pins.a), ctx.sig(pins.c), vfOf());
      const ipk = (d as { iPeak?: number }).iPeak ?? 0;
      if (ipk > 0.09 && d.direct) {
        over++;
        if (over > 3 && ctx.running()) {
          burnt = true;
          ctx.problem(`burnt${key}`, `${ctx.def.name}${key ? " " + key : ""} burned out: ~${Math.round(ipk * 1000)} mA flowed with no current-limiting resistor. Add a 220 Ω – 330 Ω resistor in series.`, "error");
          ctx.click("pop", 0.6);
          ctx.log(`💥 Burned out (${Math.round(ipk * 1000)} mA)`, "err");
          return { light: 0, burnt: true };
        }
      } else over = 0;
      if (ipk > 0.03 && !d.direct)
        ctx.problem(
          `over${key}`,
          `${ctx.def.name}${key ? " " + key : ""}: ~${Math.round(ipk * 1000)} mA through the LED (rated 20 mA)${d.gpio ? ", more than a GPIO pin should source" : ""}. Use a 220 Ω or larger series resistor.`,
          "warn",
        );
      else if (ipk > 0.09 && d.direct)
        ctx.problem(`over${key}`, `${ctx.def.name}${key ? " " + key : ""} is connected straight across a supply with no resistor — it will burn out when powered.`, "error");
      else ctx.problem(`over${key}`, null);
      if (d.reverse) ctx.problem(`rev${key}`, `${ctx.def.name}${key ? " " + key : ""} is reverse-biased (anode on the negative side) — LEDs only conduct from A (+, long leg) to C (−).`, "info");
      else ctx.problem(`rev${key}`, null);
      const on = d.light > 0.02;
      if (on !== lastOn) {
        lastOn = on;
        log(`st${key}`, on ? `${key ? key + " " : ""}ON · ${(ipk * 1000).toFixed(1)} mA${d.light < 0.99 ? ` · brightness ${Math.round(d.light * 100)}%` : ""}` : `${key ? key + " " : ""}OFF`, "evt", true);
      }
      return { light: d.light, burnt: false };
    },
    reset() {
      burnt = false;
      over = 0;
      lastOn = false;
    },
  };
}

function LedBody({ color, light, burnt, x = 5 }: { color: { on: string; off: string }; light: number; burnt?: boolean; x?: number }) {
  const fill = burnt ? "#3a3a3a" : light > 0.02 ? color.on : color.off;
  return (
    <g>
      {light > 0.02 && !burnt && <circle cx={x} cy={11} r={10 + 16 * light} fill={color.on} opacity={0.55 * light} filter="url(#glowBig)" />}
      <path d={`M${x - 8.5} 24 V10 A8.5 8.5 0 0 1 ${x + 8.5} 10 V24 Z`} fill={fill} opacity={burnt ? 1 : 0.55 + 0.45 * Math.max(light, 0.25)} stroke="rgba(0,0,0,0.35)" strokeWidth={0.5} />
      <rect x={x - 10} y={22.5} width={19} height={3} rx={0.8} fill={fill} opacity={0.9} />
      <rect x={x - 10} y={22.5} width={3} height={3} fill="rgba(0,0,0,0.25)" />
      <path d={`M${x - 5} 6 A6 6 0 0 1 ${x + 1} 3`} stroke="#fff" strokeWidth={1.6} fill="none" opacity={0.6} />
      {light > 0.5 && !burnt && <circle cx={x} cy={13} r={3.5} fill="#fff" opacity={(light - 0.5) * 1.6} />}
      {burnt && <path d={`M${x - 4} 8 l3 4 l-2 3 l4 4`} stroke="#111" strokeWidth={1} fill="none" />}
    </g>
  );
}

// --------------------------------------------------------------------- LED
const led: PartDef = {
  type: "led",
  name: "LED (5 mm)",
  category: "lights",
  description: "Light-emitting diode. Current must flow from A (anode, long leg) to C (cathode, flat side). Always use a series resistor (220 Ω typical).",
  w: 10,
  h: 40,
  pad: { l: 10, r: 10, t: 6 },
  pins: [
    { id: "C", label: "C", x: 0, y: 40, kind: "passive", desc: "Cathode (−) · short leg / flat side" },
    { id: "A", label: "A", x: 10, y: 40, kind: "passive", desc: "Anode (+) · long leg" },
  ],
  props: [
    {
      key: "color",
      label: "Color",
      type: "select",
      group: "config",
      default: "red",
      options: Object.entries(LED_COLORS).map(([k, v]) => ({ value: k, label: `${v.label} (Vf ≈ ${v.vf} V)` })),
    },
  ],
  specs: { voltage: "Vf 2.0–3.2 V depending on color", current: "20 mA max continuous" },
  keywords: "led light diode indicator",
  render: ({ part, vis }: RenderProps) => {
    const color = LED_COLORS[String(part.props.color)] ?? LED_COLORS.red;
    return (
      <g>
        <line x1={0} y1={25} x2={0} y2={40} stroke="#b8bcc2" strokeWidth={1.4} />
        <path d="M10 25 V30 L10 33 V40" stroke="#b8bcc2" strokeWidth={1.4} fill="none" />
        <LedBody color={color} light={vis.b ?? 0} burnt={vis.burnt} />
      </g>
    );
  },
  model: (ctx) => {
    const m = ledModel(ctx, { a: "A", c: "C" }, () => (LED_COLORS[ctx.prop<string>("color")] ?? LED_COLORS.red).vf);
    return {
      start: () => m.reset(),
      onChange() {
        const r = m.eval();
        ctx.vis({ b: r.light, burnt: r.burnt });
      },
      onProp() {
        const r = m.eval();
        ctx.vis({ b: r.light, burnt: r.burnt });
      },
    };
  },
};

// ------------------------------------------------------------------ RGB LED
const rgbLed: PartDef = {
  type: "rgb-led",
  name: "RGB LED",
  category: "lights",
  description: "Three LEDs (red, green, blue) in one diffused package sharing a common pin. Mix colors with PWM on each channel.",
  w: 30,
  h: 42,
  pad: { l: 4, r: 4, t: 6 },
  pins: [
    { id: "R", label: "R", x: 0, y: 42, kind: "passive", desc: "Red" },
    { id: "COM", label: "COM", x: 10, y: 42, kind: "passive", desc: "Common (cathode − or anode +, longest leg)" },
    { id: "G", label: "G", x: 20, y: 42, kind: "passive", desc: "Green" },
    { id: "B", label: "B", x: 30, y: 42, kind: "passive", desc: "Blue" },
  ],
  props: [
    {
      key: "common",
      label: "Type",
      type: "select",
      group: "config",
      default: "cathode",
      options: [
        { value: "cathode", label: "Common cathode (COM → GND)" },
        { value: "anode", label: "Common anode (COM → 3.3V/5V)" },
      ],
    },
  ],
  specs: { voltage: "Vf R 2.0 V · G 3.0 V · B 3.1 V", current: "20 mA per channel" },
  keywords: "rgb led color",
  render: ({ vis }) => {
    const r = vis.r ?? 0;
    const g = vis.g ?? 0;
    const b = vis.b ?? 0;
    const m = Math.max(r, g, b);
    const col = `rgb(${Math.round(255 * Math.min(1, r / (m || 1)) * (m > 0 ? 1 : 0.8) + (m > 0 ? 0 : 200))},${Math.round(255 * Math.min(1, g / (m || 1)) * (m > 0 ? 1 : 0.8) + (m > 0 ? 0 : 200))},${Math.round(255 * Math.min(1, b / (m || 1)) * (m > 0 ? 1 : 0.8) + (m > 0 ? 0 : 200))})`;
    return (
      <g>
        {[0, 10, 20, 30].map((x) => (
          <line key={x} x1={x} y1={26} x2={x} y2={42} stroke="#b8bcc2" strokeWidth={1.4} />
        ))}
        {m > 0.02 && <circle cx={15} cy={12} r={12 + 16 * m} fill={col} opacity={0.6 * m} filter="url(#glowBig)" />}
        <path d="M5 26 V12 A10 10 0 0 1 25 12 V26 Z" fill={m > 0.02 ? col : "#e9e7e1"} opacity={0.85} stroke="rgba(0,0,0,0.3)" strokeWidth={0.5} />
        <rect x={3} y={24} width={24} height={3} rx={1} fill={m > 0.02 ? col : "#dcd9d2"} />
        <path d="M9 8 A7 7 0 0 1 15 4" stroke="#fff" strokeWidth={1.6} fill="none" opacity={0.7} />
        <Txt x={0} y={33} size={3.4} fill="#222">R</Txt>
        <Txt x={20} y={33} size={3.4} fill="#222">G</Txt>
        <Txt x={30} y={33} size={3.4} fill="#222">B</Txt>
      </g>
    );
  },
  model: (ctx) => {
    const anode = () => ctx.prop<string>("common") === "anode";
    const mk = (ch: string, vf: number) => ledModel(ctx, anode() ? { a: "COM", c: ch } : { a: ch, c: "COM" }, () => vf, ch);
    let ms = { R: mk("R", 2.0), G: mk("G", 3.0), B: mk("B", 3.1) };
    const upd = () => ctx.vis({ r: ms.R.eval().light, g: ms.G.eval().light, b: ms.B.eval().light });
    return {
      start: () => {
        ms = { R: mk("R", 2.0), G: mk("G", 3.0), B: mk("B", 3.1) };
      },
      onChange: upd,
      onProp: () => {
        ms = { R: mk("R", 2.0), G: mk("G", 3.0), B: mk("B", 3.1) };
        upd();
      },
    };
  },
};

// ---------------------------------------------------------------- NeoPixels
function neoModel(n: number) {
  return (ctx: ModelCtx): DeviceModel => {
    let px: number[] = new Array(n).fill(0);
    let powered = false;
    const log = throttle(ctx, 1000);
    return {
      start() {
        px = new Array(n).fill(0);
      },
      onChange() {
        const pw = power(ctx, [3.5, 5.5], "VCC", "GND");
        if (pw.low) ctx.problem("power", `WS2812B runs at 3.5–5.3 V; at ${pw.v.toFixed(1)} V colors shift and LEDs may flicker.`, "warn");
        if (powered && !pw.ok) {
          px = new Array(n).fill(0);
          ctx.vis({ px });
        }
        powered = pw.ok;
      },
      neoShow(bytes: number[]) {
        if (!powered) return;
        const vcc = ctx.supply("VCC", "GND");
        const din = ctx.sig("DIN");
        if (vcc > 4.5 && din.v > 0 && din.v < 0.7 * vcc && Number.isFinite(din.v)) {
          ctx.problem("vih", `Data from a 3.3 V board into a 5 V-powered WS2812B is below its 0.7×VCC (${(0.7 * vcc).toFixed(1)} V) input threshold. It usually works, but a level shifter makes it reliable.`, "info");
        }
        const next: number[] = [];
        for (let i = 0; i < n; i++) {
          const g = bytes[i * 3] ?? 0;
          const r = bytes[i * 3 + 1] ?? 0;
          const b = bytes[i * 3 + 2] ?? 0;
          next.push((r << 16) | (g << 8) | b);
        }
        const take = Math.min(bytes.length, n * 3);
        if (take < n * 3) for (let i = Math.floor(take / 3); i < n; i++) next[i] = px[i];
        px = next;
        ctx.vis({ px: [...px] });
        const sum = px.reduce((a, c) => a + ((c >> 16) & 255) + ((c >> 8) & 255) + (c & 255), 0);
        const mA = (sum / 255) * 20 + n * 1;
        const hex = (c: number) => "#" + c.toString(16).padStart(6, "0").toUpperCase();
        log("show", `◀ ${take} bytes (${Math.floor(take / 3)} px, GRB @800 kHz, ${(take * 1.25).toFixed(0)} µs) · px0 ${hex(px[0])} · ~${Math.round(mA)} mA`, "rx");
        if (mA > 500) ctx.problem("current", `NeoPixels drawing ~${Math.round(mA)} mA — more than a USB-powered board's 5V pin should supply. Use an external 5 V supply for bright/white patterns.`, "warn");
        else ctx.problem("current", null);
        const rest = bytes.slice(n * 3);
        if (rest.length) {
          for (const p of ctx.peers("DOUT")) if (p.pin === "DIN" && typeof p.model.neoShow === "function") (p.model.neoShow as (b: number[]) => void)(rest);
        }
      },
    };
  };
}

function Pixel({ x, y, c, s = 10 }: { x: number; y: number; c: number; s?: number }) {
  const r = (c >> 16) & 255;
  const g = (c >> 8) & 255;
  const b = c & 255;
  const m = Math.max(r, g, b) / 255;
  const scale = m > 0 ? 255 / Math.max(r, g, b) : 0;
  const col = `rgb(${Math.round(r * scale)},${Math.round(g * scale)},${Math.round(b * scale)})`;
  return (
    <g>
      {m > 0.01 && <circle cx={x} cy={y} r={s * (0.7 + m)} fill={col} opacity={Math.min(0.85, 0.25 + m)} filter="url(#glow)" />}
      <rect x={x - s / 2} y={y - s / 2} width={s} height={s} rx={1} fill="#f4f1ea" stroke="#bbb" strokeWidth={0.3} />
      <circle cx={x} cy={y} r={s * 0.36} fill={m > 0.01 ? col : "#e3ddd0"} opacity={m > 0.01 ? 0.5 + 0.5 * Math.pow(m, 0.5) : 1} />
    </g>
  );
}

const neoPins = (xs: number[], y: number) => [
  { id: "DIN", label: "DIN", x: xs[0], y, kind: "in" as const, desc: "Data in (from MCU, 800 kHz)" },
  { id: "VCC", label: "5V", x: xs[1], y, kind: "power" as const, desc: "5 V supply (60 mA per pixel at full white)" },
  { id: "GND", label: "GND", x: xs[2], y, kind: "gnd" as const },
  { id: "DOUT", label: "DOUT", x: xs[3], y, kind: "out" as const, desc: "Data out → next strip's DIN" },
];

function ringDef(n: number, size: number): PartDef {
  const R = size / 2 - 12;
  const cx = size / 2;
  const cy = size / 2;
  const h = size + 20;
  return {
    type: `neopixel-ring-${n}`,
    name: `NeoPixel Ring ${n}`,
    category: "lights",
    description: `${n} addressable WS2812B RGB LEDs in a ring. One data wire controls every pixel (Adafruit_NeoPixel library).`,
    w: size,
    h,
    pins: neoPins([cx - 30, cx - 10, cx + 10, cx + 30], h),
    specs: { voltage: "5 V (3.5–5.3 V)", current: `up to ${n * 60} mA`, iface: "WS2812B single-wire 800 kHz" },
    keywords: "neopixel ws2812 ring rgb addressable",
    render: ({ vis }) => {
      const px: number[] = vis.px ?? [];
      return (
        <g>
          <circle cx={cx} cy={cy} r={R + 10} fill="#151515" />
          <circle cx={cx} cy={cy} r={R - 9} fill="#9aa0a6" opacity={0.001} />
          <circle cx={cx} cy={cy} r={R - 9} fill="none" stroke="#151515" strokeWidth={0.1} />
          <path d={`M${cx} ${cy - R - 10} A${R + 10} ${R + 10} 0 1 1 ${cx - 0.01} ${cy - R - 10} Z M${cx} ${cy - R + 9} A${R - 9} ${R - 9} 0 1 0 ${cx + 0.01} ${cy - R + 9} Z`} fill="#141414" fillRule="evenodd" />
          {Array.from({ length: n }, (_, i) => {
            const a = (i / n) * Math.PI * 2 - Math.PI / 2;
            return <Pixel key={i} x={cx + Math.cos(a) * R} y={cy + Math.sin(a) * R} c={px[i] ?? 0} />;
          })}
          {[-30, -10, 10, 30].map((dx) => (
            <rect key={dx} x={cx + dx - 1.2} y={cy + R + 8} width={2.4} height={h - (cy + R + 8)} fill="url(#goldV)" />
          ))}
          <Txt x={cx} y={cy} size={5} fill="#666">WS2812B</Txt>
        </g>
      );
    },
    model: neoModel(n),
  };
}

const stick8: PartDef = {
  type: "neopixel-stick-8",
  name: "NeoPixel Stick 8",
  category: "lights",
  description: "8 WS2812B pixels on a stick. Chain several by wiring DOUT → DIN.",
  w: 200,
  h: 40,
  pins: neoPins([20, 30, 40, 180], 40),
  specs: { voltage: "5 V", current: "up to 480 mA", iface: "WS2812B single-wire" },
  keywords: "neopixel stick strip ws2812 rgb",
  render: ({ vis }) => {
    const px: number[] = vis.px ?? [];
    return (
      <g>
        <rect x={0} y={0} width={200} height={26} rx={2} fill="#161616" />
        {Array.from({ length: 8 }, (_, i) => (
          <Pixel key={i} x={16 + i * 24} y={13} c={px[i] ?? 0} s={11} />
        ))}
        {[20, 30, 40, 180].map((x) => (
          <rect key={x} x={x - 1.2} y={26} width={2.4} height={14} fill="url(#goldV)" />
        ))}
      </g>
    );
  },
  model: neoModel(8),
};

const matrix8: PartDef = {
  type: "neopixel-matrix-8x8",
  name: "NeoPixel Matrix 8×8",
  category: "lights",
  description: "64 WS2812B pixels in a serpentine 8×8 grid (row 0 left→right, row 1 right→left, …).",
  w: 200,
  h: 220,
  pins: neoPins([70, 90, 110, 130], 220),
  specs: { voltage: "5 V", current: "up to 3.8 A (!)", iface: "WS2812B single-wire" },
  keywords: "neopixel matrix 8x8 ws2812 panel",
  render: ({ vis }) => {
    const px: number[] = vis.px ?? [];
    const cells = [];
    for (let i = 0; i < 64; i++) {
      const row = Math.floor(i / 8);
      const col = row % 2 === 0 ? i % 8 : 7 - (i % 8);
      cells.push(<Pixel key={i} x={16 + col * 24} y={16 + row * 24} c={px[i] ?? 0} s={12} />);
    }
    return (
      <g>
        <rect x={0} y={0} width={200} height={200} rx={3} fill="#121212" />
        {cells}
        {[70, 90, 110, 130].map((x) => (
          <rect key={x} x={x - 1.2} y={200} width={2.4} height={20} fill="url(#goldV)" />
        ))}
      </g>
    );
  },
  model: neoModel(64),
};

// --------------------------------------------------------------------- Lamp
const lamp: PartDef = {
  type: "lamp-12v",
  name: "Light Bulb (12 V)",
  category: "lights",
  description: "Small 12 V incandescent bulb (5 W, ~420 mA). Needs a relay, transistor or driver — a GPIO pin cannot power it.",
  w: 40,
  h: 70,
  pins: [
    { id: "1", label: "1", x: 10, y: 70, kind: "passive" },
    { id: "2", label: "2", x: 30, y: 70, kind: "passive" },
  ],
  props: [{ key: "rated", label: "Rated voltage", type: "select", group: "config", default: 12, options: [{ value: 5, label: "5 V" }, { value: 12, label: "12 V" }, { value: 24, label: "24 V" }] }],
  specs: { voltage: "12 V", current: "≈420 mA (5 W)" },
  keywords: "lamp bulb light incandescent 12v",
  render: ({ vis }) => {
    const b = vis.b ?? 0;
    return (
      <g>
        {b > 0.02 && <circle cx={20} cy={22} r={18 + 24 * b} fill="#ffcc55" opacity={0.6 * b} filter="url(#glowBig)" />}
        <path d="M20 2 C6 2 2 14 2 22 C2 31 10 36 12 42 H28 C30 36 38 31 38 22 C38 14 34 2 20 2 Z" fill={b > 0.02 ? `rgba(255,${200 + 40 * b},${120 + 80 * b},${0.5 + 0.4 * b})` : "rgba(235,240,245,0.55)"} stroke="#9aa" strokeWidth={0.6} />
        <path d="M15 40 L16 24 Q18 18 20 24 Q22 18 24 24 L25 40" stroke={vis.burnt ? "#555" : b > 0.02 ? "#fff6c0" : "#776"} strokeWidth={b > 0.02 ? 1.2 : 0.7} fill="none" />
        {vis.burnt && <path d="M17 22 l2 2" stroke="#333" strokeWidth={1} />}
        <path d="M8 10 Q10 5 15 4" stroke="#fff" strokeWidth={1.2} fill="none" opacity={0.7} />
        <rect x={11} y={42} width={18} height={14} fill="url(#steel)" stroke="#777" strokeWidth={0.4} />
        {[45, 49, 53].map((y) => (
          <line key={y} x1={11} y1={y} x2={29} y2={y + 1.5} stroke="#888" strokeWidth={0.6} />
        ))}
        <path d="M14 56 H26 L23 61 H17 Z" fill="#333" />
        <line x1={10} y1={58} x2={10} y2={70} stroke="#b8bcc2" strokeWidth={1.4} />
        <line x1={30} y1={58} x2={30} y2={70} stroke="#b8bcc2" strokeWidth={1.4} />
      </g>
    );
  },
  model: (ctx) => {
    let burnt = false;
    let over = 0;
    let last = -1;
    return {
      start() {
        burnt = false;
        over = 0;
      },
      onChange() {
        const a = ctx.sig("1");
        const c = ctx.sig("2");
        const rated = Number(ctx.prop("rated")) || 12;
        if (burnt || !Number.isFinite(a.v) || !Number.isFinite(c.v) || a.strength === 0 || c.strength === 0) {
          ctx.vis({ b: 0, burnt });
          return;
        }
        const v = Math.abs(a.v - c.v);
        const gpio = (a.kind === "gpio" && a.strength >= 2) || (c.kind === "gpio" && c.strength >= 2);
        let eff = v;
        if (gpio && v > 0.5) {
          ctx.problem("gpio", `A GPIO pin can't supply the ~${Math.round((400 * rated) / 12)} mA this bulb needs — use a relay or MOSFET. (The pin would be damaged.)`, "error");
          eff = v * 0.15;
        } else ctx.problem("gpio", null);
        let duty = 1;
        if (a.duty !== undefined) duty = a.duty;
        const b = clamp(Math.pow(eff / rated, 1.7) * duty, 0, 1.6);
        if (v > rated * 1.35) {
          over++;
          if (over > 10 && ctx.running()) {
            burnt = true;
            ctx.problem("burnt", `Bulb filament blew: ${v.toFixed(1)} V across a ${rated} V bulb.`, "error");
            ctx.click("pop", 0.5);
          }
        } else over = 0;
        const on = b > 0.05;
        if ((last > 0.05) !== on) ctx.log(on ? `ON · ${v.toFixed(1)} V · ~${Math.round(((v / rated) * 5 * 1000) / Math.max(v, 0.1))} mA` : "OFF", "evt");
        last = b;
        ctx.vis({ b: Math.min(1, b), burnt });
      },
      tick() {
        if (over > 0) this.onChange?.();
      },
    } as DeviceModel;
  },
};

export const lights: PartDef[] = [led, rgbLed, ringDef(12, 120), ringDef(16, 160), stick8, matrix8, lamp];

import type { PointerEvent as RPE } from "react";
import type { DeviceModel, PartDef } from "@/lib/types";
import { Legs, Pcb, Smd, SmdLed, Txt } from "./svg";
import { clamp, power, throttle } from "./kit";

const stop = (e: RPE) => e.stopPropagation();

function holdHandlers(setProp: (k: string, v: boolean | string | number) => void, key: string, on: boolean | string = true, off: boolean | string = false) {
  return {
    "data-control": "1",
    style: { cursor: "pointer" },
    onPointerDown: (e: RPE<SVGElement>) => {
      e.stopPropagation();
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
      setProp(key, on);
    },
    onPointerUp: (e: RPE<SVGElement>) => {
      e.stopPropagation();
      setProp(key, off);
    },
    onPointerCancel: () => setProp(key, off),
  };
}

// --------------------------------------------------------------- Pushbutton
const CAPS: Record<string, string> = { black: "#222", red: "#d32f2f", blue: "#1e63c8", green: "#2e7d32", yellow: "#f9c825", white: "#eee" };
const pushbutton: PartDef = {
  type: "pushbutton",
  name: "Push Button",
  category: "input",
  description: "12 mm tactile switch. The two legs on each side are always connected; pressing joins side 1 to side 2. Needs a pull-up (INPUT_PULLUP) or pull-down resistor.",
  w: 20,
  h: 20,
  pad: { l: 4, r: 4, t: 4, b: 4 },
  pins: [
    { id: "1a", label: "1", x: 0, y: 0, kind: "passive", desc: "Side 1 (connected to the other 1 leg)" },
    { id: "1b", label: "1", x: 0, y: 20, kind: "passive", desc: "Side 1" },
    { id: "2a", label: "2", x: 20, y: 0, kind: "passive", desc: "Side 2 (connected to the other 2 leg)" },
    { id: "2b", label: "2", x: 20, y: 20, kind: "passive", desc: "Side 2" },
  ],
  internal: [
    ["1a", "1b"],
    ["2a", "2b"],
  ],
  props: [
    { key: "pressed", label: "Press", type: "momentary", group: "env", default: false, hint: "Hold to press — or click the button cap on the board" },
    { key: "color", label: "Cap color", type: "select", group: "config", default: "red", options: Object.keys(CAPS).map((c) => ({ value: c, label: c })) },
    { key: "bounce", label: "Contact bounce", type: "boolean", group: "config", default: false, hint: "Real switches chatter for ~1–5 ms; interrupts may fire several times." },
  ],
  specs: { voltage: "≤ 12 V", current: "≤ 50 mA", extra: [["Bounce", "1–5 ms"]] },
  keywords: "button push switch tactile momentary",
  render: ({ part, setProp }) => {
    const p = !!part.props.pressed;
    return (
      <g>
        <rect x={-3} y={-3} width={26} height={26} rx={2} fill="#2b2b2b" stroke="#111" strokeWidth={0.5} />
        <rect x={-1} y={-1} width={22} height={22} rx={1.5} fill="#bfc3c8" />
        {[
          [2, 2],
          [18, 2],
          [2, 18],
          [18, 18],
        ].map(([x, y]) => (
          <circle key={`${x}${y}`} cx={x} cy={y} r={1.3} fill="#7d8187" />
        ))}
        <circle {...holdHandlers(setProp, "pressed")} cx={10} cy={10} r={p ? 6.3 : 7} fill={CAPS[String(part.props.color)] ?? "#d32f2f"} stroke="rgba(0,0,0,0.4)" strokeWidth={p ? 1.4 : 0.6} />
        {!p && <circle cx={8} cy={8} r={2.5} fill="#fff" opacity={0.3} style={{ pointerEvents: "none" }} />}
      </g>
    );
  },
  model: (ctx) => {
    let closed = !!ctx.prop("pressed");
    return {
      start() {
        closed = !!ctx.prop("pressed");
      },
      closed: () => (closed ? [["1a", "2a"]] : []),
      onProp(k) {
        if (k !== "pressed") return;
        const want = !!ctx.prop("pressed");
        if (ctx.prop("bounce") && ctx.running()) {
          const n = 3 + Math.floor(Math.random() * 4);
          for (let i = 0; i < n; i++) {
            closed = i % 2 === 0 ? want : !want;
            ctx.resolve();
          }
        }
        closed = want;
        ctx.invalidate();
        ctx.log(want ? "pressed — contacts closed" : "released — contacts open", "evt");
      },
    };
  },
};

// ------------------------------------------------------------- Slide switch
const slide: PartDef = {
  type: "slide-switch",
  name: "Slide Switch (SPDT)",
  category: "input",
  description: "Connects the middle pin (C) to pin 1 or pin 2 depending on its position. Click to flip.",
  w: 20,
  h: 30,
  pad: { l: 8, r: 8 },
  pins: [
    { id: "1", label: "1", x: 0, y: 30, kind: "passive" },
    { id: "C", label: "C", x: 10, y: 30, kind: "passive", desc: "Common" },
    { id: "2", label: "2", x: 20, y: 30, kind: "passive" },
  ],
  props: [{ key: "pos", label: "Position", type: "select", group: "env", default: 1, options: [{ value: 1, label: "C ↔ 1" }, { value: 2, label: "C ↔ 2" }] }],
  keywords: "switch slide toggle spdt",
  render: ({ part, setProp }) => {
    const p = Number(part.props.pos) === 2;
    return (
      <g>
        {[0, 10, 20].map((x) => (
          <line key={x} x1={x} y1={18} x2={x} y2={30} stroke="#b8bcc2" strokeWidth={1.4} />
        ))}
        <rect x={-7} y={4} width={34} height={14} rx={1} fill="url(#steel)" stroke="#777" strokeWidth={0.5} />
        <rect
          data-control="1"
          style={{ cursor: "pointer" }}
          onPointerDown={(e) => {
            stop(e);
            setProp("pos", p ? 1 : 2);
          }}
          x={p ? 11 : -1}
          y={-2}
          width={10}
          height={12}
          rx={1}
          fill="#222"
        />
      </g>
    );
  },
  model: (ctx) => ({
    closed: () => (Number(ctx.prop("pos")) === 2 ? [["C", "2"]] : [["C", "1"]]),
    onProp() {
      ctx.click("snap", 0.4);
      ctx.invalidate();
      ctx.log(`switched to C ↔ ${ctx.prop("pos")}`, "evt");
    },
  }),
};

// ------------------------------------------------------------ Potentiometer
function knobHandlers(get: () => number, set: (v: number) => void, min: number, max: number, sens = 0.6) {
  return {
    "data-control": "1",
    style: { cursor: "ns-resize" },
    onPointerDown: (e: RPE<SVGElement>) => {
      e.stopPropagation();
      const el = e.currentTarget as unknown as HTMLElement;
      el.setPointerCapture(e.pointerId);
      el.dataset.y = String(e.clientY);
      el.dataset.p = String(get());
    },
    onPointerMove: (e: RPE<SVGElement>) => {
      const el = e.currentTarget as unknown as HTMLElement;
      if (!el.hasPointerCapture(e.pointerId)) return;
      const dy = Number(el.dataset.y) - e.clientY;
      set(Math.round(clamp(Number(el.dataset.p) + dy * sens, min, max)));
    },
    onPointerUp: (e: RPE<SVGElement>) => {
      e.stopPropagation();
    },
  };
}

const pot: PartDef = {
  type: "potentiometer",
  name: "Potentiometer",
  category: "input",
  description: "Rotary variable resistor. Outer pins to 3.3V/5V and GND, the middle wiper gives a voltage you read with analogRead(). Drag the knob up/down.",
  w: 40,
  h: 50,
  pins: [
    { id: "1", label: "1", x: 0, y: 50, kind: "passive", desc: "End 1 (usually GND)" },
    { id: "W", label: "W", x: 20, y: 50, kind: "passive", desc: "Wiper (signal → analog pin)" },
    { id: "2", label: "2", x: 40, y: 50, kind: "passive", desc: "End 2 (usually 3.3V / 5V)" },
  ],
  props: [
    { key: "pos", label: "Knob", type: "slider", group: "env", default: 50, min: 0, max: 100, step: 1, unit: "%" },
    { key: "ohms", label: "Value", type: "select", group: "config", default: 10000, options: [1000, 5000, 10000, 50000, 100000].map((v) => ({ value: v, label: `${v / 1000} kΩ` })) },
  ],
  specs: { extra: [["Rotation", "270°"], ["Taper", "linear (B)"]] },
  keywords: "potentiometer pot knob variable resistor analog",
  render: ({ part, setProp }) => {
    const pos = Number(part.props.pos ?? 50);
    const ang = -135 + (pos / 100) * 270;
    return (
      <g>
        {[0, 20, 40].map((x) => (
          <line key={x} x1={x} y1={36} x2={x} y2={50} stroke="#b8bcc2" strokeWidth={1.6} />
        ))}
        <rect x={-2} y={2} width={44} height={36} rx={3} fill="#1f4fa8" stroke="#123" strokeWidth={0.5} />
        <circle cx={20} cy={20} r={15} fill="#1a1a1a" />
        <g {...knobHandlers(() => Number(part.props.pos ?? 50), (v) => setProp("pos", v), 0, 100)}>
          <circle cx={20} cy={20} r={12.5} fill="#e9e9e9" stroke="#999" strokeWidth={0.6} />
          {Array.from({ length: 18 }, (_, i) => (
            <line key={i} x1={20 + 12.5 * Math.cos((i * Math.PI) / 9)} y1={20 + 12.5 * Math.sin((i * Math.PI) / 9)} x2={20 + 11 * Math.cos((i * Math.PI) / 9)} y2={20 + 11 * Math.sin((i * Math.PI) / 9)} stroke="#aaa" strokeWidth={0.6} />
          ))}
          <line x1={20} y1={20} x2={20 + 10 * Math.sin((ang * Math.PI) / 180)} y2={20 - 10 * Math.cos((ang * Math.PI) / 180)} stroke="#c62828" strokeWidth={2} strokeLinecap="round" />
        </g>
        <Txt x={20} y={-4} size={4} fill="#222" weight={700}>
          {pos}%
        </Txt>
      </g>
    );
  },
  model: (ctx) => {
    const log = throttle(ctx, 300);
    return {
      resistors: () => {
        const R = Number(ctx.prop("ohms")) || 10000;
        const p = clamp(Number(ctx.prop("pos")) / 100, 0, 1);
        return [
          ["1", "W", Math.max(1, R * p)],
          ["W", "2", Math.max(1, R * (1 - p))],
        ];
      },
      onProp() {
        ctx.invalidate();
        ctx.resolve();
        const v = ctx.v("W");
        log("w", `wiper ${ctx.prop("pos")}%${Number.isFinite(v) ? ` → ${v.toFixed(2)} V` : " (ends not connected)"}`, "evt");
      },
    };
  },
};

// ----------------------------------------------------------------- Joystick
const joystick: PartDef = {
  type: "joystick-ky023",
  name: "Joystick (KY-023)",
  category: "input",
  description: "Two potentiometers (X/Y) plus a push switch. VRx/VRy go to analog pins; SW pulls to GND when pressed (use INPUT_PULLUP). Drag the stick — it springs back like the real one.",
  w: 100,
  h: 110,
  pins: [
    { id: "GND", label: "GND", x: 30, y: 110, kind: "gnd" },
    { id: "+5V", label: "+5V", x: 40, y: 110, kind: "power", desc: "Supply for the pots (use 3.3V on ESP32!)" },
    { id: "VRx", label: "VRx", x: 50, y: 110, kind: "out" },
    { id: "VRy", label: "VRy", x: 60, y: 110, kind: "out" },
    { id: "SW", label: "SW", x: 70, y: 110, kind: "out", desc: "Switch to GND (needs pull-up)" },
  ],
  props: [
    { key: "x", label: "X", type: "slider", group: "env", default: 0, min: -100, max: 100, step: 1 },
    { key: "y", label: "Y", type: "slider", group: "env", default: 0, min: -100, max: 100, step: 1 },
    { key: "press", label: "Press stick (SW)", type: "momentary", group: "env", default: false },
  ],
  keywords: "joystick thumbstick analog xy ky-023",
  render: ({ part, setProp }) => {
    const x = Number(part.props.x ?? 0);
    const y = Number(part.props.y ?? 0);
    return (
      <g>
        <Pcb w={100} h={96} color="#1b1b1b" />
        <Legs xs={[30, 40, 50, 60, 70]} y={110} />
        {["GND", "+5V", "VRx", "VRy", "SW"].map((l, i) => (
          <Txt key={l} x={30 + i * 10} y={88} size={3.4} rot={-90}>
            {l}
          </Txt>
        ))}
        <rect x={18} y={8} width={64} height={64} rx={4} fill="#444" />
        <circle cx={50} cy={40} r={26} fill="#2a2a2a" />
        <g
          data-control="1"
          style={{ cursor: "grab" }}
          onPointerDown={(e) => {
            e.stopPropagation();
            const el = e.currentTarget as unknown as HTMLElement;
            el.setPointerCapture(e.pointerId);
            el.dataset.sx = String(e.clientX);
            el.dataset.sy = String(e.clientY);
            el.dataset.moved = "0";
          }}
          onPointerMove={(e) => {
            const el = e.currentTarget as unknown as HTMLElement;
            if (!el.hasPointerCapture(e.pointerId)) return;
            const dx = e.clientX - Number(el.dataset.sx);
            const dy = e.clientY - Number(el.dataset.sy);
            if (Math.abs(dx) + Math.abs(dy) > 3) el.dataset.moved = "1";
            setProp("x", Math.round(clamp(dx * 2.5, -100, 100)));
            setProp("y", Math.round(clamp(-dy * 2.5, -100, 100)));
          }}
          onPointerUp={(e) => {
            e.stopPropagation();
            const el = e.currentTarget as unknown as HTMLElement;
            if (el.dataset.moved === "0") {
              setProp("press", true);
              setTimeout(() => setProp("press", false), 250);
            }
            setProp("x", 0);
            setProp("y", 0);
          }}
        >
          <circle cx={50 + x * 0.14} cy={40 - y * 0.14} r={17} fill={part.props.press ? "#111" : "#1d1d1d"} stroke="#000" />
          <circle cx={50 + x * 0.14} cy={40 - y * 0.14} r={13} fill="#262626" />
          {Array.from({ length: 12 }, (_, i) => (
            <circle key={i} cx={50 + x * 0.14 + 9 * Math.cos((i * Math.PI) / 6)} cy={40 - y * 0.14 + 9 * Math.sin((i * Math.PI) / 6)} r={1} fill="#3a3a3a" />
          ))}
        </g>
      </g>
    );
  },
  model: (ctx) => {
    const log = throttle(ctx, 250);
    return {
      resistors: () => {
        const fx = clamp((Number(ctx.prop("x")) + 100) / 200, 0.001, 0.999);
        const fy = clamp((Number(ctx.prop("y")) + 100) / 200, 0.001, 0.999);
        const R = 10000;
        return [
          ["+5V", "VRx", R * (1 - fx)],
          ["VRx", "GND", R * fx],
          ["+5V", "VRy", R * (1 - fy)],
          ["VRy", "GND", R * fy],
        ];
      },
      closed: () => (ctx.prop("press") ? [["SW", "GND"]] : []),
      onChange() {
        power(ctx, [3.0, 5.5], "+5V", "GND");
      },
      onProp(k) {
        ctx.invalidate();
        if (k === "press") ctx.log(ctx.prop("press") ? "SW pressed (pulled to GND)" : "SW released", "evt");
        else log("xy", `X ${ctx.prop("x")} · Y ${ctx.prop("y")} → VRx ${ctx.v("VRx").toFixed(2)} V · VRy ${ctx.v("VRy").toFixed(2)} V`, "evt");
      },
    };
  },
};

// ------------------------------------------------------------- Touch pad
const touchPad: PartDef = {
  type: "touch-pad",
  name: "Touch Pad (ESP32)",
  category: "input",
  description: "A bare copper pad for the ESP32's capacitive touch pins (T0–T9). touchRead() drops from ~70 to ~15 when touched.",
  w: 40,
  h: 50,
  pins: [{ id: "T", label: "T", x: 20, y: 50, kind: "passive", desc: "Connect to an ESP32 touch pin (e.g. GPIO4 = T0)" }],
  props: [{ key: "touch", label: "Touch", type: "momentary", group: "env", default: false }],
  keywords: "touch capacitive pad esp32",
  render: ({ part, setProp }) => (
    <g>
      <line x1={20} y1={36} x2={20} y2={50} stroke="#b8bcc2" strokeWidth={1.4} />
      <rect x={0} y={0} width={40} height={38} rx={4} fill="#2e7d32" />
      <rect {...holdHandlers(setProp, "touch")} x={5} y={5} width={30} height={28} rx={3} fill={part.props.touch ? "#ffcc80" : "url(#gold)"} />
      <Txt x={20} y={19} size={4} fill="#5d4300">{part.props.touch ? "👆" : "TOUCH"}</Txt>
    </g>
  ),
  model: (ctx) => ({
    touched: () => !!ctx.prop("touch"),
    onProp: () => ctx.log(ctx.prop("touch") ? "finger on pad (+~25 pF)" : "released", "evt"),
  }),
};

// ------------------------------------------------------- Rotary encoder
const encoder: PartDef = {
  type: "rotary-encoder",
  name: "Rotary Encoder (KY-040)",
  category: "input",
  description: "Endless knob with 20 detents. CLK and DT produce quadrature pulses (CLK leads when turning clockwise). Press the knob for SW. Drag left/right to turn.",
  w: 80,
  h: 100,
  pins: [
    { id: "CLK", label: "CLK", x: 20, y: 100, kind: "out", desc: "Output A" },
    { id: "DT", label: "DT", x: 30, y: 100, kind: "out", desc: "Output B" },
    { id: "SW", label: "SW", x: 40, y: 100, kind: "out", desc: "Push switch to GND" },
    { id: "+", label: "+", x: 50, y: 100, kind: "power" },
    { id: "GND", label: "GND", x: 60, y: 100, kind: "gnd" },
  ],
  props: [
    { key: "pos", label: "Detents turned", type: "number", group: "env", default: 0, step: 1, hint: "Change this (or drag the knob) to turn the shaft" },
    { key: "press", label: "Press knob (SW)", type: "momentary", group: "env", default: false },
  ],
  keywords: "rotary encoder knob quadrature ky-040",
  render: ({ part, setProp }) => {
    const pos = Number(part.props.pos ?? 0);
    const ang = pos * 18;
    return (
      <g>
        <Pcb w={80} h={86} color="#1b4a9e" />
        <Legs xs={[20, 30, 40, 50, 60]} y={100} />
        {["CLK", "DT", "SW", "+", "GND"].map((l, i) => (
          <Txt key={l} x={20 + i * 10} y={78} size={3.4} rot={-90}>
            {l}
          </Txt>
        ))}
        <rect x={20} y={10} width={40} height={40} rx={2} fill="url(#steel)" />
        <g
          data-control="1"
          style={{ cursor: "ew-resize" }}
          onPointerDown={(e) => {
            e.stopPropagation();
            const el = e.currentTarget as unknown as HTMLElement;
            el.setPointerCapture(e.pointerId);
            el.dataset.x = String(e.clientX);
            el.dataset.p = String(pos);
            el.dataset.moved = "0";
          }}
          onPointerMove={(e) => {
            const el = e.currentTarget as unknown as HTMLElement;
            if (!el.hasPointerCapture(e.pointerId)) return;
            const d = Math.round((e.clientX - Number(el.dataset.x)) / 14);
            if (d !== 0) el.dataset.moved = "1";
            const np = Number(el.dataset.p) + d;
            if (np !== Number(part.props.pos ?? 0)) setProp("pos", np);
          }}
          onPointerUp={(e) => {
            const el = e.currentTarget as unknown as HTMLElement;
            if (el.dataset.moved === "0") {
              setProp("press", true);
              setTimeout(() => setProp("press", false), 200);
            }
          }}
        >
          <circle cx={40} cy={30} r={16} fill="#333" stroke="#111" />
          <circle cx={40} cy={30} r={11} fill="#c9c9c9" />
          <path d={`M${40 - 11} 30 A11 11 0 0 1 ${40 + 11} 30 Z`} fill="#a9a9a9" transform={`rotate(${ang} 40 30)`} />
          <line x1={40} y1={30} x2={40} y2={20} stroke="#222" strokeWidth={2} transform={`rotate(${ang} 40 30)`} />
        </g>
        <Txt x={40} y={56} size={4}>{pos}</Txt>
      </g>
    );
  },
  model: (ctx) => {
    let a = 1;
    let b = 1;
    let pos = Number(ctx.prop("pos")) || 0;
    return {
      start() {
        a = 1;
        b = 1;
        pos = Number(ctx.prop("pos")) || 0;
      },
      resistors: () => [
        ["+", "CLK", 10000],
        ["+", "DT", 10000],
      ],
      closed: () => {
        const c: [string, string][] = [];
        if (!a) c.push(["CLK", "GND"]);
        if (!b) c.push(["DT", "GND"]);
        if (ctx.prop("press")) c.push(["SW", "GND"]);
        return c;
      },
      onChange() {
        power(ctx, [3.0, 5.5], "+", "GND");
      },
      onProp(k) {
        if (k === "press") {
          ctx.invalidate();
          ctx.log(ctx.prop("press") ? "SW pressed" : "SW released", "evt");
          return;
        }
        const target = Number(ctx.prop("pos")) || 0;
        let steps = 0;
        while (pos !== target && steps++ < 40) {
          const cw = target > pos;
          // half a quadrature cycle per detent: leading channel changes first
          const nl = a ? 0 : 1;
          if (cw) {
            a = nl;
            ctx.resolve();
            b = nl;
            ctx.resolve();
          } else {
            b = nl;
            ctx.resolve();
            a = nl;
            ctx.resolve();
          }
          pos += cw ? 1 : -1;
          ctx.click("tick", 0.25);
        }
        ctx.log(`turned to ${pos} (CLK=${a} DT=${b})`, "evt");
      },
    } as DeviceModel;
  },
};

// ------------------------------------------------------------ 4x4 Keypad
const KEYS = [
  ["1", "2", "3", "A"],
  ["4", "5", "6", "B"],
  ["7", "8", "9", "C"],
  ["*", "0", "#", "D"],
];
const keypad: PartDef = {
  type: "keypad-4x4",
  name: "Membrane Keypad 4×4",
  category: "input",
  description: "16 keys in a matrix: pressing a key connects its row wire to its column wire. Read it with the Keypad library (it scans the columns).",
  w: 160,
  h: 200,
  pins: ["R1", "R2", "R3", "R4", "C1", "C2", "C3", "C4"].map((id, i) => ({ id, label: id, x: 45 + i * 10, y: 200, kind: "passive" as const, desc: id.startsWith("R") ? `Row ${id[1]}` : `Column ${id[1]}` })),
  props: [{ key: "key", label: "Key held", type: "select", group: "env", default: "", options: [{ value: "", label: "(none)" }, ...KEYS.flat().map((k) => ({ value: k, label: k }))] }],
  keywords: "keypad matrix membrane 4x4 keys",
  render: ({ part, setProp }) => {
    const held = String(part.props.key ?? "");
    return (
      <g>
        <rect x={0} y={0} width={160} height={170} rx={4} fill="#f1f1f1" stroke="#bbb" />
        {KEYS.map((row, r) =>
          row.map((k, c) => {
            const isLetter = c === 3;
            const pressed = held === k;
            return (
              <g key={k} {...holdHandlers(setProp, "key", k, "")}>
                <rect x={10 + c * 37} y={10 + r * 39} width={31} height={33} rx={3} fill={pressed ? "#9e9e9e" : isLetter ? "#e53935" : r === 3 && c !== 1 ? "#1e88e5" : "#3a3a3a"} />
                <Txt x={25.5 + c * 37} y={26.5 + r * 39} size={12} fill="#fff" weight={700}>
                  {k}
                </Txt>
              </g>
            );
          }),
        )}
        <rect x={40} y={170} width={80} height={22} fill="#d9d9d9" />
        {Array.from({ length: 8 }, (_, i) => (
          <rect key={i} x={45 + i * 10 - 3} y={170} width={6} height={30} fill={i < 4 ? "#555" : "#777"} />
        ))}
      </g>
    );
  },
  model: (ctx) => ({
    closed: () => {
      const k = String(ctx.prop("key") ?? "");
      for (let r = 0; r < 4; r++) {
        const c = KEYS[r].indexOf(k);
        if (c >= 0) return [[`R${r + 1}`, `C${c + 1}`]];
      }
      return [];
    },
    onProp() {
      ctx.invalidate();
      const k = String(ctx.prop("key") ?? "");
      if (k) ctx.log(`key '${k}' down`, "evt");
    },
  }),
};

void Smd;
void SmdLed;
export const inputs: PartDef[] = [pushbutton, slide, pot, joystick, encoder, keypad, touchPad];

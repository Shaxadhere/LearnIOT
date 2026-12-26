import type { DeviceModel, Drive, PartDef, Signal } from "@/lib/types";
import { Chip, HeaderStrip, Hole, Pcb, PinPad, Smd, SmdLed, Txt } from "./svg";
import { clamp, gauss, power, throttle } from "./kit";

// ------------------------------------------------------------ local helpers
const live = (s: Signal) => s.strength > 0 && Number.isFinite(s.v);

/** Header pins on the left edge (pointing left) */
function LeftHeader({ ys, labels, x = 0, color = "#fff" }: { ys: number[]; labels: string[]; x?: number; color?: string }) {
  return (
    <g>
      <HeaderStrip x={x + 3} y={Math.min(...ys) - 5} w={7} h={Math.max(...ys) - Math.min(...ys) + 10} />
      {ys.map((y, i) => (
        <g key={y}>
          <rect x={x - 1} y={y - 1.2} width={6} height={2.4} fill="url(#gold)" />
          <PinPad x={x + 6.5} y={y} size={3.2} />
          <Txt x={x + 13} y={y} size={3.8} anchor="start" fill={color}>
            {labels[i]}
          </Txt>
        </g>
      ))}
    </g>
  );
}

/** Screw terminal block */
function Terminal({ x, y, n, pitch = 20, color = "#1f6fd1", vertical = true, w = 18 }: { x: number; y: number; n: number; pitch?: number; color?: string; vertical?: boolean; w?: number }) {
  const len = n * pitch;
  return (
    <g>
      {vertical ? (
        <rect x={x} y={y} width={w} height={len} rx={1.5} fill={color} stroke="rgba(0,0,0,0.4)" strokeWidth={0.5} />
      ) : (
        <rect x={x} y={y} width={len} height={w} rx={1.5} fill={color} stroke="rgba(0,0,0,0.4)" strokeWidth={0.5} />
      )}
      {Array.from({ length: n }, (_, i) => {
        const cx = vertical ? x + w / 2 : x + pitch / 2 + i * pitch;
        const cy = vertical ? y + pitch / 2 + i * pitch : y + w / 2;
        return (
          <g key={i}>
            <circle cx={cx} cy={cy} r={5.5} fill="url(#steel)" stroke="#666" strokeWidth={0.4} />
            <line x1={cx - 4} y1={cy} x2={cx + 4} y2={cy} stroke="#555" strokeWidth={1.2} transform={`rotate(35 ${cx} ${cy})`} />
          </g>
        );
      })}
    </g>
  );
}

const lead = (x1: number, y1: number, x2: number, y2: number, color = "#b8bcc2", w = 1.4) => <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth={w} strokeLinecap="round" />;

// ===================================================================== SERVO
const servo: PartDef = {
  type: "servo-sg90",
  name: "Servo SG90",
  category: "motors",
  description: "9 g micro servo. Send a 50 Hz pulse (≈544–2400 µs) on SIG and it turns its horn to 0–180°. Needs 4.8–6 V on VCC (≈ 100–250 mA while moving).",
  w: 170,
  h: 60,
  pad: { t: 12, b: 12, r: 8 },
  pins: [
    { id: "GND", label: "GND", x: 0, y: 20, kind: "gnd", desc: "Brown wire — ground" },
    { id: "VCC", label: "VCC", x: 0, y: 30, kind: "power", desc: "Red wire — 4.8–6 V supply" },
    { id: "SIG", label: "SIG", x: 0, y: 40, kind: "in", desc: "Orange wire — PWM control (50 Hz, 1–2 ms pulse)" },
  ],
  specs: { voltage: "4.8–6 V", current: "≈10 mA idle, 100–250 mA moving, 650 mA stall", iface: "PWM 50 Hz, 544–2400 µs", extra: [["Speed", "0.1 s / 60° @ 4.8 V"], ["Torque", "1.8 kg·cm"]] },
  keywords: "servo sg90 motor pwm angle",
  render: ({ vis }) => {
    const ang = typeof vis.angle === "number" ? vis.angle : 90;
    const sx = 128;
    const sy = 30;
    return (
      <g>
        <path d="M10 20 C 28 20, 32 26, 54 27" stroke="#6d4c41" strokeWidth={2.4} fill="none" />
        <path d="M10 30 C 28 30, 32 30, 54 30" stroke="#e53935" strokeWidth={2.4} fill="none" />
        <path d="M10 40 C 28 40, 32 34, 54 33" stroke="#fb8c00" strokeWidth={2.4} fill="none" />
        <rect x={-5} y={13} width={15} height={34} rx={1.5} fill="#1d1d1d" />
        {[20, 30, 40].map((y) => (
          <rect key={y} x={-2} y={y - 2} width={4} height={4} fill="#050505" stroke="#666" strokeWidth={0.4} />
        ))}
        <rect x={38} y={22} width={130} height={16} rx={2} fill="#1d55c9" stroke="#163f94" strokeWidth={0.5} />
        <circle cx={45} cy={30} r={2.6} fill="#9aa0a6" />
        <circle cx={161} cy={30} r={2.6} fill="#9aa0a6" />
        <rect x={52} y={5} width={104} height={50} rx={3} fill="#2a6ef0" stroke="#1a4fb0" strokeWidth={0.6} />
        <rect x={52} y={5} width={104} height={50} rx={3} fill="url(#pcbSheen)" />
        <circle cx={sx} cy={sy} r={21} fill="#3c7ff5" stroke="#1a4fb0" strokeWidth={0.6} />
        <circle cx={sx - 14} cy={sy + 12} r={6} fill="#3577ee" stroke="#1a4fb0" strokeWidth={0.4} />
        <Txt x={82} y={24} size={8} weight={800} fill="#e3ecff">
          SG90
        </Txt>
        <Txt x={82} y={36} size={3.8} fill="#cfe0ff">
          9g micro servo
        </Txt>
        <g transform={`rotate(${ang - 90} ${sx} ${sy})`}>
          <path d={`M${sx - 5} ${sy} L${sx - 3.2} ${sy - 32} A3.2 3.2 0 0 1 ${sx + 3.2} ${sy - 32} L${sx + 5} ${sy} Z`} fill="#fafafa" stroke="#c8c8c8" strokeWidth={0.6} />
          {[10, 16, 22, 28].map((d) => (
            <circle key={d} cx={sx} cy={sy - d} r={0.9} fill="#9e9e9e" />
          ))}
        </g>
        <circle cx={sx} cy={sy} r={6.5} fill="#fafafa" stroke="#c8c8c8" strokeWidth={0.6} />
        <circle cx={sx} cy={sy} r={2} fill="#888" />
        {typeof vis.angle === "number" && (
          <Txt x={sx} y={-6} size={5} fill="#1d2a3a">
            {Math.round(ang)}°
          </Txt>
        )}
      </g>
    );
  },
  model: (ctx) => {
    let angle = 90;
    let target = 90;
    let lastUs = 0;
    let hasSig = false;
    let pw = { ok: false, v: 0, low: false };
    let moving = false;
    let lastVis = -1;
    const log = throttle(ctx, 250);
    const stopSound = () => {
      if (moving) ctx.sound(null);
      moving = false;
    };
    return {
      start() {
        angle = 90;
        target = 90;
        lastUs = 0;
        hasSig = false;
        moving = false;
        lastVis = -1;
      },
      onChange() {
        pw = power(ctx, [4.0, 6.0], "VCC", "GND");
        const vs = ctx.sig("VCC");
        if (vs.kind === "gpio" && vs.strength >= 2 && pw.ok)
          ctx.problem("gpio", "Servo VCC is powered from a GPIO pin — it can't supply the 100–650 mA a servo draws. Use the 5V/VIN pin or an external 5 V supply.", "error");
        else ctx.problem("gpio", null);
        const s = ctx.sig("SIG");
        let us = s.servoUs;
        if (!us && live(s) && s.strength >= 2 && s.freq && s.freq >= 40 && s.freq <= 400 && s.duty !== undefined && s.duty > 0 && s.duty < 1) us = (s.duty * 1e6) / s.freq;
        if (us && pw.ok) {
          target = clamp(((us - 544) / (2400 - 544)) * 180, 0, 180);
          if (Math.abs(us - lastUs) > 3) {
            lastUs = us;
            log("pwm", `PWM ${Math.round(us)} µs @${Math.round(s.freq ?? 50)} Hz → ${Math.round(target)}°`, "rx");
          }
          hasSig = true;
        } else if (hasSig) {
          hasSig = false;
          lastUs = 0;
          log("nosig", pw.ok ? "No PWM signal — holding position (no torque)" : "Lost power — horn stops", "evt", true);
        }
        if (!pw.ok) stopSound();
      },
      tick(dt) {
        if (!pw.ok) {
          stopSound();
          return;
        }
        const speed = pw.v >= 4.6 ? 600 : pw.v >= 4.0 ? 480 : 140;
        const diff = target - angle;
        const step = (speed * dt) / 1000;
        if (hasSig && Math.abs(diff) > 0.4) {
          angle += Math.sign(diff) * Math.min(step, Math.abs(diff));
          if (!moving) moving = true;
          ctx.sound({ freq: 380 + Math.abs(diff) * 3 + (pw.low ? -80 : 0), gain: 0.035, timbre: "servo" });
        } else stopSound();
        let shown = angle;
        if (pw.low && hasSig) shown = angle + gauss() * 2.5;
        if (Math.abs(shown - lastVis) > 0.25) {
          lastVis = shown;
          ctx.vis({ angle: shown });
        }
      },
      dispose() {
        ctx.sound(null);
      },
    };
  },
};

// ================================================================== DC MOTOR
const PROP_COLORS: Record<string, string> = { red: "#e53935", yellow: "#fdd835", blue: "#1e88e5", green: "#43a047" };
const dcMotor: PartDef = {
  type: "dc-motor",
  name: "DC Motor (3–6 V)",
  category: "motors",
  description: "Small brushed hobby motor (type 130) with a propeller. Spins faster with more voltage; reverse the polarity to reverse direction. Needs a driver (L298N, transistor or MOSFET) — not a GPIO pin.",
  w: 60,
  h: 70,
  pad: { t: 12, l: 6, r: 6 },
  pins: [
    { id: "+", label: "+", x: 20, y: 70, kind: "passive", desc: "Motor terminal (+)" },
    { id: "-", label: "−", x: 40, y: 70, kind: "passive", desc: "Motor terminal (−)" },
  ],
  props: [
    {
      key: "color",
      label: "Propeller",
      type: "select",
      group: "config",
      default: "red",
      options: Object.keys(PROP_COLORS).map((k) => ({ value: k, label: k[0].toUpperCase() + k.slice(1) })),
    },
  ],
  specs: { voltage: "3–6 V", current: "≈150–250 mA running, ~800 mA stall", extra: [["No-load speed", "≈9000 rpm @ 6 V"]] },
  keywords: "dc motor fan propeller 130",
  render: ({ vis, part }) => {
    const ang = vis.angle ?? 0;
    const sp = Math.abs(vis.speed ?? 0);
    const col = PROP_COLORS[String(part.props.color)] ?? PROP_COLORS.red;
    return (
      <g>
        {lead(20, 52, 20, 70, "#e53935", 1.6)}
        {lead(40, 52, 40, 70, "#212121", 1.6)}
        <rect x={16} y={48} width={8} height={6} fill="#c9a227" />
        <rect x={36} y={48} width={8} height={6} fill="#c9a227" />
        <circle cx={30} cy={28} r={26} fill="url(#steel)" stroke="#6f7378" strokeWidth={0.6} />
        <circle cx={30} cy={28} r={19} fill="none" stroke="#9a9da2" strokeWidth={0.8} />
        <circle cx={18} cy={28} r={2} fill="#555" />
        <circle cx={42} cy={28} r={2} fill="#555" />
        {sp > 0.05 && <circle cx={30} cy={28} r={28} fill={col} opacity={Math.min(0.45, sp * 0.5)} />}
        <g transform={`rotate(${ang} 30 28)`} opacity={sp > 0.6 ? 0.35 : 1}>
          {[0, 120, 240].map((a) => (
            <path key={a} d="M30 28 C 25 18, 26 4, 31 1 C 36 4, 36 18, 30 28 Z" fill={col} stroke="rgba(0,0,0,0.35)" strokeWidth={0.5} transform={`rotate(${a} 30 28)`} />
          ))}
        </g>
        <circle cx={30} cy={28} r={4.5} fill="#333" />
        <circle cx={30} cy={28} r={1.6} fill="#ccc" />
        <Txt x={20} y={60} size={4} fill="#c62828">
          +
        </Txt>
        {typeof vis.rpm === "number" && vis.rpm > 0 && (
          <Txt x={30} y={-6} size={4.6} fill="#1d2a3a">
            {`${Math.round(vis.rpm)} rpm`}
          </Txt>
        )}
      </g>
    );
  },
  model: (ctx) => {
    let target = 0;
    let speed = 0;
    let angle = 0;
    let lastState = "stop";
    const log = throttle(ctx, 600);
    return {
      start() {
        target = 0;
        speed = 0;
        angle = 0;
        lastState = "stop";
      },
      onChange() {
        const a = ctx.sig("+");
        const b = ctx.sig("-");
        if (!live(a) || !live(b)) {
          target = 0;
          ctx.problem("gpio", null);
          return;
        }
        let v = a.v - b.v;
        const hi = v >= 0 ? a : b;
        const duty = hi.duty !== undefined ? hi.duty : 1;
        const gpio = (a.kind === "gpio" && a.strength >= 2 && a.v > 0.5) || (b.kind === "gpio" && b.strength >= 2 && b.v > 0.5);
        if (gpio && Math.abs(v) > 0.5) {
          ctx.problem("gpio", "Motor wired straight to a GPIO pin: a pin gives ~20–40 mA but the motor needs 150–250 mA. It barely twitches and can damage the pin — use an L298N, a transistor or a MOSFET.", "error");
          v *= 0.12;
        } else ctx.problem("gpio", null);
        if (Math.abs(v) > 9) ctx.problem("ov", `${Math.abs(v).toFixed(1)} V across a 3–6 V motor — it will overheat and wear out quickly.`, "warn");
        else ctx.problem("ov", null);
        const eff = v * duty;
        const mag = Math.abs(eff);
        target = mag < 0.9 ? 0 : Math.sign(eff) * clamp((mag - 0.7) / (6 - 0.7), 0, 1.5);
        if (mag >= 0.3 && mag < 0.9) ctx.problem("stall", `Only ${mag.toFixed(1)} V effective across the motor — not enough to overcome friction, it stalls.`, "info");
        else ctx.problem("stall", null);
      },
      tick(dt) {
        const k = 1 - Math.exp(-dt / 160);
        speed += (target - speed) * k;
        if (Math.abs(speed) < 0.004 && target === 0) speed = 0;
        const mag = Math.abs(speed);
        angle = (angle + speed * 1300 * (dt / 1000)) % 360;
        const rpm = mag * 9000;
        if (mag > 0.01) ctx.sound({ freq: 70 + 220 * Math.min(1.3, mag), gain: 0.03 + 0.06 * Math.min(1, mag), timbre: "motor" });
        else ctx.sound(null);
        const st = mag > 0.02 ? (speed > 0 ? "cw" : "ccw") : "stop";
        if (st !== lastState) {
          lastState = st;
          log("st", st === "stop" ? "Stopped" : `Spinning ${st === "cw" ? "clockwise" : "counter-clockwise"} · ~${Math.round(Math.abs(target) * 9000)} rpm`, "evt", true);
        }
        ctx.vis({ angle, speed, rpm });
      },
      dispose() {
        ctx.sound(null);
      },
    };
  },
};

// ===================================================================== L298N
const l298n: PartDef = {
  type: "l298n",
  name: "L298N Motor Driver",
  category: "motors",
  description: "Dual H-bridge for two DC motors (or one stepper). IN1/IN2 set motor A's direction, ENA its speed (PWM). Motor supply 5–35 V on the 12V terminal; the on-board regulator can output 5 V when the 12V input is ≥ 7 V.",
  w: 170,
  h: 170,
  pins: [
    { id: "OUT1", label: "OUT1", x: 0, y: 60, kind: "out", desc: "Motor A terminal 1" },
    { id: "OUT2", label: "OUT2", x: 0, y: 80, kind: "out", desc: "Motor A terminal 2" },
    { id: "OUT3", label: "OUT3", x: 170, y: 60, kind: "out", desc: "Motor B terminal 1" },
    { id: "OUT4", label: "OUT4", x: 170, y: 80, kind: "out", desc: "Motor B terminal 2" },
    { id: "12V", label: "12V", x: 30, y: 170, kind: "power", desc: "Motor supply input 5–35 V" },
    { id: "GND", label: "GND", x: 40, y: 170, kind: "gnd", desc: "Ground — must be shared with the microcontroller" },
    { id: "5V", label: "5V", x: 50, y: 170, kind: "power", desc: "5 V out (regulator jumper on, 12V ≥ 7 V) or 5 V logic input" },
    { id: "ENA", label: "ENA", x: 80, y: 170, kind: "in", desc: "Enable / speed motor A (PWM). Jumper = always on" },
    { id: "IN1", label: "IN1", x: 90, y: 170, kind: "in" },
    { id: "IN2", label: "IN2", x: 100, y: 170, kind: "in" },
    { id: "IN3", label: "IN3", x: 110, y: 170, kind: "in" },
    { id: "IN4", label: "IN4", x: 120, y: 170, kind: "in" },
    { id: "ENB", label: "ENB", x: 130, y: 170, kind: "in", desc: "Enable / speed motor B (PWM). Jumper = always on" },
  ],
  props: [
    { key: "enaJumper", label: "ENA jumper fitted (full speed)", type: "boolean", group: "config", default: true, hint: "Remove it to control motor A's speed with PWM on ENA" },
    { key: "enbJumper", label: "ENB jumper fitted (full speed)", type: "boolean", group: "config", default: true },
    { key: "regJumper", label: "5 V regulator jumper", type: "boolean", group: "config", default: true, hint: "On: the 5V pin outputs 5 V when 12V ≥ 7 V" },
  ],
  specs: { voltage: "Motor 5–35 V · logic 5 V", current: "2 A per channel (peak 3 A)", iface: "IN1–IN4 direction, ENA/ENB PWM", extra: [["Voltage drop", "≈1.8–3 V across the bridge"]] },
  keywords: "l298n motor driver h-bridge dual",
  render: ({ vis, part }) => {
    const ena = part.props.enaJumper !== false;
    const enb = part.props.enbJumper !== false;
    const reg = part.props.regJumper !== false;
    const hdr = [80, 90, 100, 110, 120, 130];
    return (
      <g>
        <Pcb x={5} y={5} w={160} h={148} color="#b3261e" r={3} />
        <Hole x={14} y={14} r={3} />
        <Hole x={156} y={14} r={3} />
        <Hole x={14} y={144} r={3} />
        <Hole x={156} y={144} r={3} />
        {/* heatsink */}
        <rect x={50} y={8} width={70} height={62} rx={2} fill="#1e1e1e" />
        {Array.from({ length: 9 }, (_, i) => (
          <rect key={i} x={53 + i * 7.6} y={10} width={3.8} height={58} fill="#2f2f2f" />
        ))}
        <Chip x={58} y={70} w={54} h={14} label="L298N" />
        {/* caps / regulator */}
        <circle cx={34} cy={112} r={9} fill="#1d1d1d" stroke="#555" strokeWidth={0.6} />
        <circle cx={34} cy={112} r={9} fill="none" stroke="#9e9e9e" strokeWidth={1.4} strokeDasharray="6 50" />
        <circle cx={136} cy={112} r={9} fill="#1d1d1d" stroke="#555" strokeWidth={0.6} />
        <Chip x={70} y={98} w={20} h={12} label="78M05" />
        {Array.from({ length: 8 }, (_, i) => (
          <rect key={i} x={98 + (i % 4) * 7} y={98 + Math.floor(i / 4) * 9} width={4} height={6} fill="#222" rx={0.8} />
        ))}
        <SmdLed x={60} y={124} on={vis.pwr ? 1 : 0} color="#ff1744" />
        <Txt x={60} y={130} size={3}>
          PWR
        </Txt>
        {/* terminals */}
        <Terminal x={0} y={50} n={2} />
        <Terminal x={152} y={50} n={2} />
        <Terminal x={20} y={150} n={3} pitch={10} vertical={false} w={20} />
        <Txt x={14} y={44} size={3.6}>
          OUT1/2
        </Txt>
        <Txt x={156} y={44} size={3.6}>
          OUT3/4
        </Txt>
        <Txt x={30} y={143} size={3.4}>
          12V
        </Txt>
        <Txt x={40} y={143} size={3.4}>
          GND
        </Txt>
        <Txt x={50} y={143} size={3.4}>
          5V
        </Txt>
        {/* reg jumper */}
        <rect x={20} y={130} width={8} height={5} rx={1} fill={reg ? "#111" : "none"} stroke="#ddd" strokeWidth={0.4} />
        <Txt x={24} y={126} size={2.8}>
          5V-EN
        </Txt>
        {/* header */}
        <HeaderStrip x={75} y={160} w={60} h={10} />
        {hdr.map((x) => (
          <PinPad key={x} x={x} y={170 - 5} size={3.4} />
        ))}
        {["ENA", "IN1", "IN2", "IN3", "IN4", "ENB"].map((l, i) => (
          <Txt key={l} x={hdr[i]} y={152} size={3.2} rot={-90} anchor="start">
            {l}
          </Txt>
        ))}
        {ena && <rect x={76} y={157} width={8} height={10} rx={1} fill="#111" stroke="#444" strokeWidth={0.4} />}
        {enb && <rect x={126} y={157} width={8} height={10} rx={1} fill="#111" stroke="#444" strokeWidth={0.4} />}
        <Txt x={85} y={136} size={3.4} fill="#ffd9d6">
          {vis.a ? `A: ${vis.a}` : ""}
        </Txt>
        <Txt x={85} y={142} size={3.4} fill="#ffd9d6">
          {vis.b ? `B: ${vis.b}` : ""}
        </Txt>
      </g>
    );
  },
  model: (ctx) => {
    type Outs = Record<string, Drive | null>;
    let outs: Outs = { OUT1: null, OUT2: null, OUT3: null, OUT4: null };
    let five: Drive | null = null;
    let lastKey = "";
    const log = throttle(ctx, 300);
    const lastDesc: Record<string, string> = { A: "", B: "" };
    const lvl = (pin: string) => {
      const s = ctx.sig(pin);
      return live(s) && s.v > 2.3;
    };
    const channel = (en: string, jumper: boolean, i1: string, i2: string, o1: string, o2: string, vh: number, logic: boolean, name: string) => {
      const ens = ctx.sig(en);
      let duty = 1;
      let enabled = jumper;
      if (!jumper) {
        enabled = live(ens) && ens.v > 2.3;
        if (enabled && ens.duty !== undefined) duty = ens.duty;
      }
      if (!logic || !enabled) {
        outs[o1] = null;
        outs[o2] = null;
        const d = !logic ? "off" : "coast (EN low)";
        if (lastDesc[name] !== d) {
          lastDesc[name] = d;
          log(name, `Motor ${name}: ${d}`, "evt", true);
        }
        return d === "off" ? "" : "coast";
      }
      const a = lvl(i1);
      const b = lvl(i2);
      const mk = (on: boolean): Drive => (on ? { v: vh, strength: 2, kind: "driver", r: 1, duty: duty < 1 ? duty : undefined, freq: duty < 1 ? (ens.freq ?? 1000) : undefined, src: "L298N" } : { v: 0.3, strength: 2, kind: "driver", r: 1, src: "L298N" });
      outs[o1] = mk(a);
      outs[o2] = mk(b);
      const dir = a === b ? "brake" : a ? "forward" : "reverse";
      const desc = `${dir}${dir !== "brake" && duty < 1 ? ` · ${Math.round(duty * 100)}% PWM` : ""}`;
      if (lastDesc[name] !== desc) {
        lastDesc[name] = desc;
        log(name, `Motor ${name}: ${desc} (${i1}=${a ? "H" : "L"}, ${i2}=${b ? "H" : "L"}) → ${o1}=${a ? vh.toFixed(1) : "0"} V, ${o2}=${b ? vh.toFixed(1) : "0"} V`, "evt", true);
      }
      return desc;
    };
    const compute = () => {
      const v12 = ctx.supply("12V", "GND");
      const reg = ctx.prop<boolean>("regJumper") !== false;
      five = reg && v12 >= 7 ? { v: 5, strength: 3, kind: "supply", r: 0.5, src: "L298N 78M05" } : null;
      const ext5 = !five ? ctx.supply("5V", "GND") : 5;
      const logic = v12 >= 4.5 && (!!five || ext5 >= 4.5);
      const s12 = ctx.sig("12V");
      const sg = ctx.sig("GND");
      if (v12 < 0.5) ctx.problem("power", `L298N has no motor supply: connect a 5–35 V source to the 12V terminal and its − to GND (share GND with the microcontroller).`, s12.strength === 0 && sg.strength === 0 ? "info" : "warn");
      else if (!logic) ctx.problem("power", `L298N logic needs 5 V: with ${v12.toFixed(1)} V on 12V the regulator ${reg ? "can't" : "is disabled and can't"} produce it — feed 5 V into the 5V pin.`, "warn");
      else ctx.problem("power", null);
      const vh = Math.max(0, v12 - 1.8);
      const a = channel("ENA", ctx.prop<boolean>("enaJumper") !== false, "IN1", "IN2", "OUT1", "OUT2", vh, logic, "A");
      const b = channel("ENB", ctx.prop<boolean>("enbJumper") !== false, "IN3", "IN4", "OUT3", "OUT4", vh, logic, "B");
      const key = JSON.stringify([outs, five]);
      ctx.vis({ pwr: v12 > 4 || ext5 > 4, a, b });
      if (key !== lastKey) {
        lastKey = key;
        ctx.invalidate();
      }
    };
    return {
      start() {
        outs = { OUT1: null, OUT2: null, OUT3: null, OUT4: null };
        five = null;
        lastKey = "";
        lastDesc.A = lastDesc.B = "";
      },
      drive(pin: string) {
        if (pin in outs) return outs[pin];
        if (pin === "5V") return five;
        return null;
      },
      onChange: compute,
      onProp: compute,
    };
  },
};

// ============================================================ STEPPER 28BYJ-48
const PHASES = ["1000", "1100", "0100", "0110", "0010", "0011", "0001", "1001"];
const stepper: PartDef = {
  type: "stepper-28byj48",
  name: "Stepper 28BYJ-48 + ULN2003",
  category: "motors",
  description: "5 V geared unipolar stepper with its ULN2003 driver board. 2048 full steps (4096 half-steps) per revolution, max ≈15 RPM. With Arduino's Stepper library pass the pins in the order IN1, IN3, IN2, IN4.",
  w: 260,
  h: 140,
  pad: { t: 4 },
  pins: [
    { id: "IN1", label: "IN1", x: 0, y: 40, kind: "in", desc: "Coil A (blue)" },
    { id: "IN2", label: "IN2", x: 0, y: 50, kind: "in", desc: "Coil B (pink)" },
    { id: "IN3", label: "IN3", x: 0, y: 60, kind: "in", desc: "Coil C (yellow)" },
    { id: "IN4", label: "IN4", x: 0, y: 70, kind: "in", desc: "Coil D (orange)" },
    { id: "-", label: "−", x: 0, y: 100, kind: "gnd", desc: "Ground" },
    { id: "+", label: "+", x: 0, y: 110, kind: "power", desc: "5–12 V motor supply (5 V for this motor)" },
  ],
  specs: { voltage: "5 V", current: "≈240 mA (all coils)", iface: "4 GPIO → ULN2003 Darlington array", extra: [["Gear ratio", "≈1:64"], ["Steps/rev", "2048 full · 4096 half"], ["Max speed", "≈15 RPM"]] },
  keywords: "stepper 28byj-48 uln2003 motor",
  render: ({ vis }) => {
    const coils: number[] = vis.coils ?? [0, 0, 0, 0];
    const ang = vis.angle ?? 0;
    const jit = vis.jitter ? (Math.random() - 0.5) * 3 : 0;
    const mx = 200;
    const my = 72;
    return (
      <g>
        <Pcb x={6} y={6} w={128} h={128} color="#1c6b35" r={3} />
        <Hole x={14} y={14} r={2.6} />
        <Hole x={126} y={14} r={2.6} />
        <Hole x={14} y={126} r={2.6} />
        <Hole x={126} y={126} r={2.6} />
        <Chip x={50} y={36} w={24} h={52} label="ULN2003" pins={8} vertical />
        {["A", "B", "C", "D"].map((l, i) => (
          <g key={l}>
            <circle cx={96} cy={36 + i * 14} r={4.4} fill={coils[i] ? "#ff1744" : "#5a1010"} stroke="#300" strokeWidth={0.4} />
            {coils[i] ? <circle cx={96} cy={36 + i * 14} r={9} fill="#ff1744" opacity={0.5} filter="url(#glow)" /> : null}
            <Txt x={106} y={36 + i * 14} size={4}>
              {l}
            </Txt>
          </g>
        ))}
        <rect x={84} y={98} width={44} height={14} rx={1} fill="#f5f5f0" stroke="#bbb" strokeWidth={0.5} />
        {[0, 1, 2, 3, 4].map((i) => (
          <rect key={i} x={88 + i * 8} y={102} width={4} height={6} fill="#ddd" stroke="#999" strokeWidth={0.3} />
        ))}
        <Smd x={36} y={110} />
        <rect x={20} y={92} width={10} height={6} rx={1} fill="#111" />
        <Txt x={25} y={88} size={3}>
          ON/OFF
        </Txt>
        <LeftHeader ys={[40, 50, 60, 70]} labels={["IN1", "IN2", "IN3", "IN4"]} />
        <LeftHeader ys={[100, 110]} labels={["−", "+"]} />
        <Txt x={28} y={122} size={3.2}>
          5-12V
        </Txt>
        {/* cable */}
        {["#1e88e5", "#f48fb1", "#fdd835", "#fb8c00", "#e53935"].map((c, i) => (
          <path key={c} d={`M${90 + i * 8} 98 C ${100 + i * 8} 70, 140 ${60 + i * 3}, 154 ${62 + i * 4}`} stroke={c} strokeWidth={1.6} fill="none" />
        ))}
        {/* motor */}
        <rect x={mx - 56} y={my - 8} width={112} height={16} rx={8} fill="url(#steel)" stroke="#777" strokeWidth={0.5} />
        <circle cx={mx - 50} cy={my} r={3} fill="#666" />
        <circle cx={mx + 50} cy={my} r={3} fill="#666" />
        <circle cx={mx} cy={my} r={50} fill="url(#steel)" stroke="#6f7378" strokeWidth={0.6} />
        <circle cx={mx} cy={my} r={44} fill="#c6c9cd" stroke="#999" strokeWidth={0.5} />
        <path d={`M${mx - 26} ${my + 40} A46 46 0 0 0 ${mx + 26} ${my + 40} L${mx + 20} ${my + 52} H${mx - 20} Z`} fill="#1e5bd8" />
        <Txt x={mx} y={my + 30} size={4.6} fill="#555">
          28BYJ-48 5V
        </Txt>
        <g transform={`rotate(${ang + jit} ${mx} ${my - 8})`}>
          <circle cx={mx} cy={my - 8} r={11} fill="#d9dce0" stroke="#888" strokeWidth={0.6} />
          <rect x={mx - 2.5} y={my - 8 - 30} width={5} height={30} rx={2.5} fill="#e53935" stroke="#9a1c1c" strokeWidth={0.5} />
          <path d={`M${mx - 3} ${my - 11} h6 v6 h-6 Z`} fill="#bbb" />
        </g>
        <circle cx={mx} cy={my - 8} r={3.2} fill="#9aa0a6" />
        {typeof vis.deg === "number" && (
          <Txt x={mx} y={my + 62} size={4.6} fill="#1d2a3a">
            {`${vis.deg.toFixed(1)}°  ${vis.rpm ? `${vis.rpm.toFixed(1)} RPM` : ""}`}
          </Txt>
        )}
      </g>
    );
  },
  model: (ctx) => {
    let phase = -1;
    let pos = 0;
    let lastVisPos = NaN;
    let steps = 0;
    let winSteps = 0;
    let winStart = 0;
    let lastClick = 0;
    let rpm = 0;
    let jitterUntil = 0;
    let powered = false;
    let lastDir = 0;
    const log = throttle(ctx, 700);
    const emit = () => {
      const deg = ((pos / 4096) * 360) % 360;
      ctx.vis({ angle: deg, deg: (deg + 360) % 360, rpm });
      lastVisPos = pos;
    };
    return {
      start() {
        phase = -1;
        pos = 0;
        steps = 0;
        winSteps = 0;
        winStart = 0;
        rpm = 0;
        lastVisPos = NaN;
        powered = false;
      },
      onChange() {
        const pw = power(ctx, [4.5, 12.5], "+", "-");
        powered = pw.ok;
        const bits = ["IN1", "IN2", "IN3", "IN4"].map((p) => {
          const s = ctx.sig(p);
          return live(s) && s.v > 2.0 ? 1 : 0;
        });
        ctx.vis({ coils: powered ? bits : [0, 0, 0, 0] });
        if (!powered) return;
        const pattern = bits.join("");
        if (pattern === "0000") return;
        const q = PHASES.indexOf(pattern);
        if (q < 0) {
          jitterUntil = ctx.now() + 120;
          ctx.vis({ jitter: true });
          log("bad", `Coil pattern ${pattern} energizes opposite coils → the rotor just vibrates. With Stepper(), pass pins as IN1, IN3, IN2, IN4.`, "warn");
          ctx.problem("order", "The stepper is buzzing instead of turning: the coil sequence is wrong. For Arduino's Stepper library use Stepper(2048, IN1, IN3, IN2, IN4).", "warn");
          return;
        }
        if (phase < 0) {
          phase = q;
          return;
        }
        const d = (q - phase + 8) % 8;
        phase = q;
        if (d === 0) return;
        if (d === 4) {
          jitterUntil = ctx.now() + 120;
          ctx.vis({ jitter: true });
          log("bad", `Skipped half the sequence (pattern ${pattern}) — rotor can't tell direction and vibrates in place. Check the pin order (IN1, IN3, IN2, IN4).`, "warn");
          ctx.problem("order", "The stepper is buzzing instead of turning: the coil sequence is wrong. For Arduino's Stepper library use Stepper(2048, IN1, IN3, IN2, IN4).", "warn");
          return;
        }
        ctx.problem("order", null);
        const delta = d <= 3 ? d : d - 8;
        pos += delta;
        steps += Math.abs(delta);
        winSteps += Math.abs(delta);
        const dir = Math.sign(delta);
        if (dir !== lastDir) {
          lastDir = dir;
          log("dir", `Turning ${dir > 0 ? "clockwise" : "counter-clockwise"} (${Math.abs(delta) === 1 ? "half" : "full"}-step drive)`, "evt", true);
        }
        const t = ctx.now();
        if (t - lastClick > 18) {
          lastClick = t;
          ctx.click("tick", 0.12);
        }
      },
      tick() {
        const t = ctx.now();
        if (t - winStart >= 500) {
          const dt = t - winStart;
          rpm = winStart ? (winSteps / 4096) * (60000 / dt) : 0;
          if (winSteps > 0) log("rate", `${winSteps} half-steps in ${Math.round(dt)} ms · ${rpm.toFixed(1)} RPM · position ${(((pos / 4096) * 360) % 360).toFixed(1)}° · total ${steps}`, "rx");
          if (rpm > 17) ctx.problem("fast", `Stepping at ${rpm.toFixed(0)} RPM — a real 28BYJ-48 stalls above ≈15 RPM.`, "warn");
          else ctx.problem("fast", null);
          winSteps = 0;
          winStart = t;
          ctx.vis({ rpm });
        }
        if (pos !== lastVisPos) emit();
        if (jitterUntil && t > jitterUntil) {
          jitterUntil = 0;
          ctx.vis({ jitter: false });
        }
        void powered;
      },
    };
  },
};

// ===================================================================== RELAY
const relay: PartDef = {
  type: "relay-module",
  name: "Relay Module (5 V, 1-ch)",
  category: "motors",
  description: "Electromechanical switch: a small signal on IN flips the COM contact from NC to NO so you can switch lamps, pumps or mains loads (10 A). Most modules are LOW-level triggered.",
  w: 170,
  h: 80,
  pins: [
    { id: "VCC", label: "VCC", x: 0, y: 30, kind: "power", desc: "5 V coil supply" },
    { id: "GND", label: "GND", x: 0, y: 40, kind: "gnd" },
    { id: "IN", label: "IN", x: 0, y: 50, kind: "in", desc: "Control input (LOW-level trigger by default)" },
    { id: "NO", label: "NO", x: 170, y: 20, kind: "passive", desc: "Normally Open — connected to COM when the relay is ON" },
    { id: "COM", label: "COM", x: 170, y: 40, kind: "passive", desc: "Common contact" },
    { id: "NC", label: "NC", x: 170, y: 60, kind: "passive", desc: "Normally Closed — connected to COM when the relay is OFF" },
  ],
  props: [
    {
      key: "trigger",
      label: "Trigger",
      type: "select",
      group: "config",
      default: "low",
      options: [
        { value: "low", label: "LOW-level trigger (most modules)" },
        { value: "high", label: "HIGH-level trigger" },
      ],
    },
  ],
  specs: { voltage: "5 V coil (≈70 mA)", current: "Contacts 10 A @ 250 VAC / 30 VDC", iface: "Digital IN (optocoupler)", extra: [["Pull-in", "≥ 3.75 V"], ["Switching time", "≈10 ms"]] },
  keywords: "relay switch module srd-05vdc",
  render: ({ vis }) => {
    const on = !!vis.on;
    return (
      <g>
        <Pcb x={5} y={4} w={150} h={72} color="#1d4fa3" r={3} />
        <Hole x={14} y={68} r={2.6} />
        <Hole x={146} y={12} r={2.6} />
        <LeftHeader ys={[30, 40, 50]} labels={["VCC", "GND", "IN"]} />
        <SmdLed x={36} y={16} on={vis.pwr ? 1 : 0} color="#ff1744" />
        <Txt x={36} y={10} size={3}>
          PWR
        </Txt>
        <SmdLed x={36} y={64} on={on ? 1 : 0} color="#00e676" />
        <Txt x={44} y={64} size={3} anchor="start">
          {on ? "ON" : "IN"}
        </Txt>
        <Chip x={42} y={30} w={10} h={14} label="" color="#222" />
        <Smd x={56} y={50} color="#111" />
        <rect x={60} y={8} width={72} height={58} rx={2} fill="#1565c0" stroke="#0d3c7a" strokeWidth={0.6} />
        <rect x={60} y={8} width={72} height={58} rx={2} fill="url(#pcbSheen)" />
        <Txt x={96} y={20} size={4.6} weight={700} fill="#e3f2fd">
          SONGLE
        </Txt>
        <Txt x={96} y={30} size={3.8} fill="#e3f2fd">
          SRD-05VDC-SL-C
        </Txt>
        <Txt x={96} y={40} size={3.2} fill="#bbdefb">
          10A 250VAC 10A 30VDC
        </Txt>
        <g transform={`translate(96 54)`}>
          <circle cx={-14} cy={0} r={2} fill="#bbdefb" />
          <line x1={-12} y1={0} x2={10} y2={on ? -5 : 5} stroke="#e3f2fd" strokeWidth={1.4} strokeLinecap="round" />
          <circle cx={12} cy={-5} r={1.6} fill={on ? "#fff59d" : "#90caf9"} />
          <circle cx={12} cy={5} r={1.6} fill={!on ? "#fff59d" : "#90caf9"} />
        </g>
        <Terminal x={150} y={10} n={3} color="#2e7d32" pitch={20} w={20} />
        <Txt x={144} y={20} size={3.4} anchor="end">
          NO
        </Txt>
        <Txt x={144} y={40} size={3.4} anchor="end">
          COM
        </Txt>
        <Txt x={144} y={60} size={3.4} anchor="end">
          NC
        </Txt>
      </g>
    );
  },
  model: (ctx) => {
    let energized = false;
    let lastWarn = "";
    return {
      start() {
        energized = false;
      },
      closed() {
        return energized ? [["COM", "NO"]] : [["COM", "NC"]];
      },
      onChange() {
        const pw = power(ctx, [4.5, 5.5], "VCC", "GND");
        const v = ctx.supply("VCC", "GND");
        const s = ctx.sig("IN");
        const low = ctx.prop<string>("trigger") !== "high";
        let active = false;
        if (live(s) && v > 0.5) active = low ? s.v < v - 2.5 : s.v > 2.0;
        const canPull = v >= 3.75;
        if (active && !canPull && pw.ok) {
          ctx.problem("coil", `Relay coil only gets ${v.toFixed(1)} V — a 5 V relay needs ≥ 3.75 V to pull in, so it clicks weakly or not at all. Power VCC from 5V/VIN.`, "warn");
          if (lastWarn !== "coil") ctx.log(`IN active but coil voltage ${v.toFixed(1)} V is too low to pull in`, "warn");
          lastWarn = "coil";
        } else {
          ctx.problem("coil", null);
          lastWarn = "";
        }
        if (low && live(s) && s.strength === 1 && s.kind === "pull" && v > 0.5) {
          /* floating-with-pullup input: inactive, fine */
        }
        const e = active && canPull && pw.ok;
        if (e !== energized) {
          energized = e;
          ctx.click("relay", 0.9);
          ctx.log(e ? "Coil energized → COM–NO closed (click)" : "Coil released → COM–NC closed (clack)", "evt");
          ctx.invalidate();
        }
        ctx.vis({ pwr: v > 0.5, on: energized });
      },
      onProp() {
        this.onChange?.();
      },
    } as DeviceModel;
  },
};

// ============================================================ VIBRATION MOTOR
const vibration: PartDef = {
  type: "vibration-motor",
  name: "Vibration Motor Module",
  category: "motors",
  description: "Coin (pancake) vibration motor on a small driver board — like the buzz in a phone. IN HIGH (or PWM) makes it vibrate.",
  w: 70,
  h: 60,
  pins: [
    { id: "IN", label: "IN", x: 0, y: 20, kind: "in", desc: "Control (HIGH = vibrate, PWM = strength)" },
    { id: "VCC", label: "VCC", x: 0, y: 30, kind: "power", desc: "3.3–5 V" },
    { id: "GND", label: "GND", x: 0, y: 40, kind: "gnd" },
  ],
  specs: { voltage: "3.3–5 V", current: "≈60–90 mA", iface: "Digital / PWM" },
  keywords: "vibration motor haptic coin buzz",
  render: ({ vis }) => {
    const on = (vis.level ?? 0) > 0.02;
    const jx = on ? (vis.jx ?? 0) : 0;
    const jy = on ? (vis.jy ?? 0) : 0;
    return (
      <g>
        <Pcb x={4} y={4} w={62} h={52} color="#0d47a1" r={3} />
        <LeftHeader ys={[20, 30, 40]} labels={["IN", "VCC", "GND"]} />
        <Smd x={32} y={48} color="#111" />
        <SmdLed x={32} y={12} on={on ? 1 : 0} color="#ff1744" />
        <g transform={`translate(${jx} ${jy})`}>
          <path d="M44 44 C 46 50, 52 50, 54 46" stroke="#e53935" strokeWidth={1} fill="none" />
          <circle cx={48} cy={30} r={14} fill="url(#steel)" stroke="#777" strokeWidth={0.6} />
          <circle cx={48} cy={30} r={10} fill="none" stroke="#999" strokeWidth={0.5} />
          <Txt x={48} y={30} size={3.4} fill="#555">
            1027
          </Txt>
        </g>
        {on &&
          [0, 1, 2].map((i) => (
            <path key={i} d={`M${64 + i * 3} ${22 - i * 2} q3 8 0 16`} stroke="#1d2a3a" strokeWidth={0.7} fill="none" opacity={0.6 - i * 0.15} />
          ))}
      </g>
    );
  },
  model: (ctx) => {
    let level = 0;
    let lastOn = false;
    return {
      start() {
        level = 0;
        lastOn = false;
      },
      onChange() {
        const pw = power(ctx, [3.0, 5.5], "VCC", "GND");
        const s = ctx.sig("IN");
        let l = 0;
        if (pw.ok && live(s) && s.v > 1.8) l = s.duty !== undefined ? s.duty : 1;
        level = l * Math.min(1, pw.v / 5);
        const on = level > 0.05;
        if (on !== lastOn) {
          lastOn = on;
          ctx.log(on ? `Vibrating${level < 0.95 ? ` at ${Math.round(level * 100)}%` : ""}` : "Stopped", "evt");
        }
        if (!on) {
          ctx.sound(null);
          ctx.vis({ level: 0 });
        }
      },
      tick() {
        if (level > 0.05) {
          const a = 1.6 * level;
          ctx.vis({ level, jx: (Math.random() - 0.5) * a, jy: (Math.random() - 0.5) * a });
          ctx.sound({ freq: 150 + 60 * level, gain: 0.05 * level, timbre: "buzz" });
        }
      },
      dispose() {
        ctx.sound(null);
      },
    };
  },
};

export const motors: PartDef[] = [servo, dcMotor, l298n, stepper, relay, vibration];

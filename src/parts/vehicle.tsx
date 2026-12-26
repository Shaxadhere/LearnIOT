/**
 * Vehicle-side hardware for the TrackerPro tracker:
 *  - vehicle-obd2   a car (OBD-II on CAN, ISO 15765-4) or truck (SAE J1939) under test: supply, ignition, ECU
 *  - sn65hvd230     3.3 V CAN transceiver module (MCU TWAI ⇄ CANH/CANL)
 *  - pc817          optocoupler for the ignition sense input
 *  - ao3401         P-MOSFET high-side switch for the switched peripheral rail
 *  - buck-converter automotive 8–40 V → 5 V DC-DC
 *
 * CAN is simulated at frame level. A frame travels: board runtime → transceiver.canFromMcu(frame)
 * → every bus node's canBus(frame, fromId) (nodes = parts whose CANH and CANL pins share our nets)
 * → a receiving transceiver delivers it to its MCU with canToMcu(frame) on the CRX net.
 * Each frame carries the bit rate it was sent at; a node at another rate can't decode it (no ACK).
 */
import type { PointerEvent as RPE } from "react";
import type { DeviceModel, ModelCtx, PartDef } from "@/lib/types";
import type { CanFrame } from "@/lib/native/protocol";
import { Hole, Pcb, PinPad, Smd, SmdLed, Txt } from "./svg";
import { clamp, gauss, power, throttle } from "./kit";

const hx = (n: number, w = 2) => n.toString(16).toUpperCase().padStart(w, "0");
const fmtId = (f: CanFrame) => (f.ext ? hx(f.id, 8) : hx(f.id, 3));
const fmtData = (d: number[]) => d.map((b) => hx(b)).join(" ");

/**
 * Live kinematics published by running vehicle models, read by an IMU / GNSS mounted "in" the vehicle.
 *  accelLong  m/s², + = speeding up (vehicle forward axis)
 *  accelLat   m/s², + = towards the right (centripetal force of a right-hand bend)
 *  yawRate    °/s,  + = counter-clockwise seen from above (left turn), like a Z-up gyro
 *  turned     °,    compass heading change since power-on (+ = clockwise)
 */
export type VehicleMotion = { at: number; accelLong: number; accelLat: number; yawRate: number; turned: number; speedKmh: number; engine: boolean; ignition: boolean };
export const vehicleMotion = new Map<string, VehicleMotion>();

/** Driver limits when following the speed slider: [accelerate, brake] in m/s² */
const STYLES: Record<string, { car: [number, number]; truck: [number, number] }> = {
  calm: { car: [1.5, 1.8], truck: [0.5, 1.0] },
  normal: { car: [2.2, 2.6], truck: [0.8, 1.8] },
  aggressive: { car: [3.6, 4.8], truck: [1.3, 3.6] },
};
const SHARP_TURN_RADIUS = 25; // m: a tight urban corner / roundabout
/** 6×4 truck wheel positions as J1939 numbers them (axle, position left → right) */
const TRUCK_WHEELS = [
  { key: "FL", axle: 0, pos: 0 },
  { key: "FR", axle: 0, pos: 1 },
  { key: "RLo", axle: 1, pos: 0 },
  { key: "RLi", axle: 1, pos: 1 },
  { key: "RRi", axle: 1, pos: 2 },
  { key: "RRo", axle: 1, pos: 3 },
];

function holdHandlers(setProp: (k: string, v: boolean) => void, key: string) {
  return {
    "data-control": "1",
    style: { cursor: "pointer" },
    onPointerDown: (e: RPE<SVGElement>) => {
      e.stopPropagation();
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
      setProp(key, true);
    },
    onPointerUp: (e: RPE<SVGElement>) => {
      e.stopPropagation();
      setProp(key, false);
    },
    onPointerCancel: () => setProp(key, false),
  };
}

type CanNode = { id: string; model: DeviceModel };

/** Parts whose CANH sits on our CANH net and whose CANL sits on our CANL net */
function busNodes(ctx: ModelCtx): CanNode[] {
  const lo = new Set(ctx.peers("CANL").filter((p) => p.pin === "CANL").map((p) => p.id));
  const seen = new Set<string>();
  const out: CanNode[] = [];
  for (const p of ctx.peers("CANH")) {
    if (p.pin !== "CANH" || !lo.has(p.id) || seen.has(p.id) || p.id === ctx.id) continue;
    if (typeof p.model.canBus !== "function") continue;
    seen.add(p.id);
    out.push({ id: p.id, model: p.model });
  }
  return out;
}

function sendOnBus(ctx: ModelCtx, f: CanFrame, except?: string): boolean {
  let acked = false;
  for (const n of busNodes(ctx)) {
    if (n.id === except) continue;
    try {
      acked = !!(n.model.canBus as (f: CanFrame, from: string) => boolean)(f, ctx.id) || acked;
    } catch (e) {
      console.error("canBus failed", e);
    }
  }
  return acked;
}

function swappedCheck(ctx: ModelCtx) {
  const swapped = ctx.peers("CANH").some((p) => p.pin === "CANL") || ctx.peers("CANL").some((p) => p.pin === "CANH");
  ctx.problem("swap", swapped ? `${ctx.def.name}: CANH is wired to another node's CANL — the differential pair is swapped, nobody can decode a frame.` : null, "error");
}

// ====================================================================== Vehicle
const PROTOCOLS = [
  { value: "obd11_500", label: "OBD-II CAN 11-bit 500k (most cars)" },
  { value: "obd29_500", label: "OBD-II CAN 29-bit 500k" },
  { value: "obd11_250", label: "OBD-II CAN 11-bit 250k" },
  { value: "obd29_250", label: "OBD-II CAN 29-bit 250k" },
  { value: "j1939_250", label: "J1939 250k (trucks, black Deutsch)" },
  { value: "j1939_500", label: "J1939 500k (green Deutsch)" },
];

const PIDS_BASIC = [0x01, 0x03, 0x04, 0x05, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x13, 0x1c, 0x1f, 0x20, 0x21, 0x2f, 0x31, 0x33, 0x40, 0x42, 0x46, 0x49];
const PIDS_MODERN = [...PIDS_BASIC, 0x5a, 0x5c, 0x5e, 0x60, 0x80, 0xa0, 0xa6];

function bitmap(base: number, set: Set<number>) {
  const b = [0, 0, 0, 0];
  for (let i = 0; i < 32; i++) if (set.has(base + i + 1)) b[i >> 3] |= 0x80 >> (i & 7);
  return b;
}

function encodeDtc(code: string): [number, number] | null {
  const m = code.trim().toUpperCase().match(/^([PCBU])([0-3])([0-9A-F])([0-9A-F])([0-9A-F])$/);
  if (!m) return null;
  const letter = "PCBU".indexOf(m[1]);
  return [(letter << 6) | (Number(m[2]) << 4) | parseInt(m[3], 16), (parseInt(m[4], 16) << 4) | parseInt(m[5], 16)];
}

function parseSpns(text: string): [number, number][] {
  const out: [number, number][] = [];
  for (const tok of text.split(",")) {
    const m = tok.match(/(?:SPN\s*)?(\d+)\s*(?:FMI|[:/.])\s*(\d+)/i);
    if (m) out.push([Number(m[1]) & 0x7ffff, Number(m[2]) & 0x1f]);
  }
  return out;
}

const VIN_DEFAULT = "JTDBR32E720045871";

interface Tx {
  at: number;
  frame: CanFrame;
}

const vehicle: PartDef = {
  type: "vehicle-obd2",
  name: "Vehicle (OBD-II / J1939)",
  category: "comms",
  description:
    "The car or truck under test: battery supply on OBD pin 16 (Deutsch B), ignition-switched +V for a fuse tap, and an engine ECU on the CAN bus that answers OBD-II service 01/03/07/09 requests (cars) or broadcasts J1939 PGNs (trucks). Drive it from the right panel.",
  w: 240,
  h: 170,
  pins: [
    { id: "+12V", label: "+V", x: 40, y: 170, kind: "power", desc: "Battery + (OBD pin 16 / Deutsch B) — 12 V car, 24 V truck" },
    { id: "GND", label: "GND", x: 70, y: 170, kind: "gnd", desc: "Chassis / signal ground (OBD pins 4 + 5, Deutsch A)" },
    { id: "CANH", label: "CANH", x: 110, y: 170, kind: "io", desc: "CAN-H (OBD pin 6 / Deutsch C)" },
    { id: "CANL", label: "CANL", x: 130, y: 170, kind: "io", desc: "CAN-L (OBD pin 14 / Deutsch D)" },
    { id: "IGN", label: "IGN", x: 200, y: 170, kind: "power", desc: "Ignition-switched + from a fuse tap (open when the ignition is off)" },
  ],
  props: [
    { key: "kind", label: "Vehicle", type: "select", group: "config", default: "car", options: [{ value: "car", label: "Car (12 V, OBD-II)" }, { value: "truck", label: "Truck (24 V, J1939)" }] },
    { key: "protocol", label: "Bus protocol", type: "select", group: "config", default: "obd11_500", options: PROTOCOLS },
    { key: "broadcast", label: "Broadcast traffic on the OBD port", type: "boolean", group: "config", default: true, hint: "Off = a gateway car: only diagnostic answers reach the port." },
    { key: "pidSet", label: "ECU PID support", type: "select", group: "config", default: "modern", options: [{ value: "modern", label: "Modern (fuel rate, oil temp, odometer)" }, { value: "basic", label: "Basic 2008-era (estimated fuel)" }] },
    { key: "vin", label: "VIN", type: "text", group: "config", default: VIN_DEFAULT },
    { key: "ignition", label: "Ignition on", type: "boolean", group: "env", default: true },
    { key: "engine", label: "Engine running", type: "boolean", group: "env", default: true },
    { key: "speed", label: "Speed (target)", type: "slider", group: "env", default: 0, min: 0, max: 200, step: 1, unit: "km/h", hint: "The vehicle accelerates / brakes towards this at a realistic rate." },
    { key: "rpm", label: "RPM (0 = automatic)", type: "slider", group: "env", default: 0, min: 0, max: 7000, step: 50, unit: "rpm" },
    { key: "throttle", label: "Throttle (0 = automatic)", type: "slider", group: "env", default: 0, min: 0, max: 100, step: 1, unit: "%" },
    {
      key: "style",
      label: "Driving style",
      type: "select",
      group: "env",
      default: "normal",
      options: [
        { value: "calm", label: "Calm" },
        { value: "normal", label: "Normal (stays under harsh limits)" },
        { value: "aggressive", label: "Aggressive (harsh accel / braking)" },
      ],
      hint: "How hard the driver accelerates and brakes to reach the speed slider. Car: calm 1.5 / 1.8, normal 2.2 / 2.6, aggressive 3.6 / 4.8 m/s².",
    },
    { key: "hardBrake", label: "Hard brake (hold)", type: "momentary", group: "env", default: false, hint: "Emergency stop with ABS: ~0.8 g in a car, ~0.55 g in a truck. Let go and the driver keeps the speed reached." },
    { key: "floorIt", label: "Floor it (hold)", type: "momentary", group: "env", default: false, hint: "Full throttle with kick-down (~4.5 m/s² from a standstill, fading with speed). Let go to cruise at the speed reached." },
    { key: "turnLeft", label: "Sharp turn left (hold)", type: "momentary", group: "env", default: false, hint: `A ${SHARP_TURN_RADIUS} m bend at the current speed: sideways force = v² / r, harsh above ~34 km/h.` },
    { key: "turnRight", label: "Sharp turn right (hold)", type: "momentary", group: "env", default: false },
    { key: "steer", label: "Steering (− left · + right)", type: "slider", group: "env", default: 0, min: -100, max: 100, step: 1, unit: "%", hint: "Full lock = 6 m turn radius (12 m truck). Sideways force is capped by tyre grip (~0.8 g car, ~0.35 g truck)." },
    { key: "coolant", label: "Coolant", type: "slider", group: "env", default: 88, min: -20, max: 130, step: 1, unit: "°C" },
    { key: "fuel", label: "Fuel level", type: "slider", group: "env", default: 62, min: 0, max: 100, step: 1, unit: "%" },
    { key: "ambient", label: "Outside air", type: "slider", group: "env", default: 31, min: -20, max: 55, step: 1, unit: "°C" },
    { key: "odometer", label: "Odometer", type: "number", group: "env", default: 48213, step: 1, unit: "km" },
    { key: "tirePsi", label: "Truck tyre pressure (TPMS)", type: "slider", group: "env", default: 105, min: 40, max: 130, step: 1, unit: "psi", hint: "Trucks broadcast it on J1939 (PGN 65268). Cars don't put TPMS on the OBD port." },
    {
      key: "puncture",
      label: "Slow puncture (truck)",
      type: "select",
      group: "env",
      default: "none",
      options: [
        { value: "none", label: "None" },
        { value: "FL", label: "Front left" },
        { value: "FR", label: "Front right" },
        { value: "RLo", label: "Rear left, outer" },
        { value: "RLi", label: "Rear left, inner" },
        { value: "RRi", label: "Rear right, inner" },
        { value: "RRo", label: "Rear right, outer" },
      ],
    },
    { key: "dtcs", label: "Stored DTCs", type: "text", group: "env", default: "", hint: 'Cars: "P0301,P0420". Trucks: "SPN 110 FMI 0, 100:1".' },
    { key: "pendingDtcs", label: "Pending DTCs", type: "text", group: "env", default: "" },
  ],
  specs: { voltage: "12.4 V resting / 14.1 V charging (24 / 27.8 V truck)", iface: "ISO 15765-4 CAN (OBD-II) or SAE J1939", extra: [["ECU address", "7E0 → 7E8 (11-bit), 18DA10F1 → 18DAF110 (29-bit)"]] },
  keywords: "car truck vehicle obd obd2 obd-ii j1939 can ecu ignition",
  render: ({ part, vis, setProp }) => {
    const truck = part.props.kind === "truck";
    const spd = Number(vis.speed ?? 0);
    const rpm = Number(vis.rpm ?? 0);
    const ign = vis.ign ?? !!part.props.ignition;
    const on = vis.live;
    const needle = (cx: number, cy: number, r: number, frac: number, color: string) => {
      const a = ((-225 + clamp(frac, 0, 1) * 270) * Math.PI) / 180;
      return <line x1={cx} y1={cy} x2={cx + Math.cos(a) * r} y2={cy + Math.sin(a) * r} stroke={color} strokeWidth={1.8} strokeLinecap="round" />;
    };
    const ticks = (cx: number, cy: number, r: number, n: number) =>
      Array.from({ length: n + 1 }, (_, i) => {
        const a = ((-225 + (i / n) * 270) * Math.PI) / 180;
        return <line key={i} x1={cx + Math.cos(a) * (r - 4)} y1={cy + Math.sin(a) * (r - 4)} x2={cx + Math.cos(a) * r} y2={cy + Math.sin(a) * r} stroke="#9aa" strokeWidth={0.8} />;
      });
    const maxRpm = truck ? 3000 : 8000;
    const gf = Number(vis.gforce ?? 0);
    const pedal = (key: string, x: number, w: number, label: string, color: string) => {
      const down = !!part.props[key];
      return (
        <g {...holdHandlers(setProp, key)}>
          <rect x={x} y={105} width={w} height={12} rx={3} fill={down ? color : "#262a31"} stroke={down ? "#fff" : "#475569"} strokeWidth={0.6} />
          <Txt x={x + w / 2} y={111.2} size={3.6} fill="#fff" weight={700}>
            {label}
          </Txt>
        </g>
      );
    };
    return (
      <g>
        <rect x={0} y={0} width={240} height={122} rx={12} fill="#14171c" stroke="#000" />
        <rect x={4} y={4} width={232} height={114} rx={10} fill="url(#pcbSheen)" opacity={0.4} />
        {/* speedometer */}
        <circle cx={58} cy={58} r={44} fill="#0b0d10" stroke="#30353d" strokeWidth={2} />
        {ticks(58, 58, 42, 10)}
        {on && needle(58, 58, 36, spd / (truck ? 120 : 220), "#ff5a36")}
        <circle cx={58} cy={58} r={3} fill="#555" />
        <Txt x={58} y={78} size={9} fill={on ? "#fff" : "#555"} weight={700}>
          {on ? Math.round(spd) : "--"}
        </Txt>
        <Txt x={58} y={88} size={4} fill="#8a9099">
          km/h
        </Txt>
        {/* tachometer */}
        <circle cx={182} cy={58} r={44} fill="#0b0d10" stroke="#30353d" strokeWidth={2} />
        {ticks(182, 58, 42, truck ? 6 : 8)}
        {on && needle(182, 58, 36, rpm / maxRpm, "#ff5a36")}
        <circle cx={182} cy={58} r={3} fill="#555" />
        <Txt x={182} y={78} size={8} fill={on ? "#fff" : "#555"} weight={700}>
          {on ? Math.round(rpm) : "--"}
        </Txt>
        <Txt x={182} y={88} size={4} fill="#8a9099">
          rpm
        </Txt>
        {/* center cluster */}
        <rect x={102} y={14} width={36} height={64} rx={4} fill="#0b0d10" stroke="#30353d" />
        <Txt x={120} y={24} size={9} fill={on ? "#7ee787" : "#333"} weight={800}>
          {on ? vis.gear ?? "P" : ""}
        </Txt>
        <Txt x={120} y={36} size={3.6} fill={on ? "#cbd5e1" : "#333"}>
          {on ? `${Math.floor(Number(vis.odo ?? part.props.odometer)).toString().padStart(6, "0")} km` : ""}
        </Txt>
        <Txt x={120} y={44} size={3.4} fill={on ? "#cbd5e1" : "#333"}>
          {on ? `${Number(vis.volts ?? 0).toFixed(1)} V · ${Math.round(Number(vis.coolant ?? 0))}°C` : ""}
        </Txt>
        <rect x={107} y={50} width={26} height={4} rx={2} fill="#222" />
        {on && <rect x={107} y={50} width={26 * clamp(Number(vis.fuel ?? 0) / 100, 0, 1)} height={4} rx={2} fill={Number(vis.fuel ?? 0) < 12 ? "#f59e0b" : "#38bdf8"} />}
        <Txt x={120} y={58} size={3.2} fill="#8a9099">
          FUEL
        </Txt>
        {on && vis.mil && (
          <Txt x={110} y={68} size={6} fill="#f59e0b">
            ⚠
          </Txt>
        )}
        {on && (
          <Txt x={130} y={68} size={3.4} fill={vis.bus ? "#7ee787" : "#64748b"}>
            CAN
          </Txt>
        )}
        {on && (
          <Txt x={120} y={74.5} size={3.4} fill={gf >= 0.3 ? "#f59e0b" : "#94a3b8"}>
            {`${gf.toFixed(2)} g`}
          </Txt>
        )}
        {/* driver inputs (hold) */}
        {pedal("turnLeft", 6, 38, "◀ TURN", "#0369a1")}
        {pedal("turnRight", 48, 38, "TURN ▶", "#0369a1")}
        {pedal("hardBrake", 156, 36, "BRAKE", "#b91c1c")}
        {pedal("floorIt", 196, 38, "FLOOR IT", "#15803d")}
        {/* ignition key + engine start */}
        <g
          data-control="1"
          style={{ cursor: "pointer" }}
          onPointerDown={(e) => {
            e.stopPropagation();
            setProp("ignition", !part.props.ignition);
          }}
        >
          <circle cx={98} cy={102} r={10} fill="#262a31" stroke="#475569" />
          <rect x={96} y={93} width={4} height={14} rx={1.5} fill="#cbd5e1" transform={`rotate(${ign ? 60 : 0} 98 102)`} />
          <Txt x={98} y={116} size={3.4} fill="#94a3b8">
            {ign ? "ON" : "OFF"}
          </Txt>
        </g>
        <g
          data-control="1"
          style={{ cursor: "pointer" }}
          onPointerDown={(e) => {
            e.stopPropagation();
            setProp("engine", !part.props.engine);
            if (!part.props.engine && !part.props.ignition) setProp("ignition", true);
          }}
        >
          <circle cx={142} cy={102} r={10} fill={vis.eng ? "#7f1d1d" : "#262a31"} stroke={vis.eng ? "#ef4444" : "#475569"} />
          <Txt x={142} y={100} size={3} fill="#fff" weight={700}>
            ENGINE
          </Txt>
          <Txt x={142} y={104.5} size={3} fill="#fff" weight={700}>
            {vis.eng ? "STOP" : "START"}
          </Txt>
        </g>
        {/* diagnostic connector */}
        {truck ? (
          <g>
            <circle cx={120} cy={140} r={13} fill="#1f2937" stroke="#000" />
            {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
              <circle key={i} cx={120 + (i === 8 ? 0 : Math.cos((i * Math.PI) / 4) * 8)} cy={140 + (i === 8 ? 0 : Math.sin((i * Math.PI) / 4) * 8)} r={1.4} fill="#c9a227" />
            ))}
            <Txt x={120} y={158} size={3.4} fill="#cbd5e1">
              Deutsch HD10-9
            </Txt>
          </g>
        ) : (
          <g>
            <path d="M92 130 H148 L142 152 H98 Z" fill="#1f2937" stroke="#000" />
            {Array.from({ length: 8 }, (_, i) => (
              <rect key={`a${i}`} x={98 + i * 5.6} y={134} width={2.4} height={5} fill="#c9a227" />
            ))}
            {Array.from({ length: 8 }, (_, i) => (
              <rect key={`b${i}`} x={100 + i * 5} y={143} width={2.4} height={5} fill="#c9a227" />
            ))}
            <Txt x={120} y={158} size={3.4} fill="#cbd5e1">
              OBD-II (J1962)
            </Txt>
          </g>
        )}
        {/* harness */}
        <path d="M110 150 V170 M130 150 V170" stroke="#e5e7eb" strokeWidth={1.4} fill="none" />
        <path d="M100 150 C70 156 40 156 40 170" stroke="#e53935" strokeWidth={1.6} fill="none" />
        <path d="M104 150 C80 158 70 160 70 170" stroke="#212121" strokeWidth={1.6} fill="none" />
        <path d="M200 122 V170" stroke="#1e88e5" strokeWidth={1.6} fill="none" />
        <rect x={192} y={128} width={16} height={9} rx={1.5} fill="#f59e0b" />
        <Txt x={200} y={132.5} size={3} fill="#111">
          5A
        </Txt>
        <Txt x={200} y={143} size={3} fill="#94a3b8">
          fuse tap
        </Txt>
      </g>
    );
  },
  model: (ctx) => {
    // ---- driving state
    let v = 0; // km/h
    let rpm = 0;
    let accel = 0; // m/s², smoothed
    let latA = 0; // m/s², smoothed, + = towards the right
    let turned = 0; // ° of compass heading change since power-on
    let flooring = false;
    let odo = Number(ctx.prop("odometer")) || 0;
    let fuel = Number(ctx.prop("fuel")) || 0;
    let runSince = 0;
    let crankUntil = 0;
    let wasEngine = false;
    let volts = 0;
    let gear = "P";
    let lastVisAt = 0;
    let lastVisKey = "";
    let lastBusAt = -1e9;
    const due = new Map<string, number>();
    const outq: Tx[] = [];
    let iso: { id: number; ext: boolean; frames: number[][]; seq: number; waitFc: boolean; fcDeadline: number; stMin: number; nextAt: number } | null = null;
    let bam: { frames: CanFrame[]; nextAt: number } | null = null;
    let j1939Count = 0;
    let tireIdx = 0;
    let j1939LogAt = 0;
    const log = throttle(ctx, 2500);
    const misLog = throttle(ctx, 4000);

    const truck = () => ctx.prop<string>("kind") === "truck";
    const proto = () => ctx.prop<string>("protocol");
    const busKbps = () => (proto().endsWith("250") ? 250 : 500);
    const isObd = () => proto().startsWith("obd");
    const ext29 = () => proto().startsWith("obd29");
    const ign = () => !!ctx.prop<boolean>("ignition");
    const engine = () => ign() && !!ctx.prop<boolean>("engine");
    const pids = () => new Set(ctx.prop<string>("pidSet") === "basic" ? PIDS_BASIC : PIDS_MODERN);
    const dtcList = (key: string) =>
      String(ctx.prop(key) ?? "")
        .split(/[\s,;]+/)
        .map(encodeDtc)
        .filter(Boolean) as [number, number][];

    const supplyV = () => {
      const base = truck() ? 2 : 1;
      if (crankUntil > ctx.now()) return 9.6 * base;
      return (engine() ? 14.1 : ign() ? 12.2 : 12.4) * base;
    };

    const values = () => {
      const t = clamp(Number(ctx.prop("throttle")) || 0, 0, 100);
      const amb = Number(ctx.prop("ambient"));
      const cool = Number(ctx.prop("coolant"));
      const throttlePct = !engine() ? 0 : t || (flooring ? 100 : clamp(14 + Math.max(0, accel) * 18 + v * 0.12, 0, 100));
      const load = !engine() ? 0 : clamp(18 + (throttlePct - 14) * 0.9 + Math.max(0, accel) * 10, 0, 100);
      const disp = truck() ? 11 : 1.8;
      const maf = !engine() ? 0 : ((rpm / 60) * (disp / 2) * 1.18 * load) / 100;
      const lph = !engine() ? 0 : truck() ? 2.8 + load * 0.32 + v * 0.04 : ((maf / 14.7) * 3600) / 745;
      return {
        throttle: throttlePct,
        load,
        maf,
        lph,
        map: engine() ? 30 + load * 0.7 : 101,
        timing: engine() ? 8 + (rpm / 1000) * 4 - load * 0.05 : 0,
        iat: amb + 6 + (v < 10 ? 8 : 0),
        coolant: cool,
        oil: cool + (engine() ? 6 : 0),
        ambient: amb,
        runtime: runSince ? Math.floor((ctx.now() - runSince) / 1000) : 0,
        pedal: clamp(throttlePct * 0.9, 0, 100),
      };
    };

    // ------------------------------------------------------------- OBD-II
    const respond = (payload: number[], functional: boolean): number[] | null => {
      const sid = payload[0];
      const V = values();
      if (sid === 0x01) {
        const p = payload[1];
        const set = pids();
        if (p % 0x20 === 0 && p <= 0xc0) {
          if (p !== 0 && !set.has(p)) return null; // bitmap only exists if the previous one advertised it
          return [0x41, p, ...bitmap(p, set)];
        }
        if (!set.has(p)) return null;
        const b1 = (x: number) => clamp(Math.round(x), 0, 255);
        const b2 = (x: number) => {
          const n = clamp(Math.round(x), 0, 65535);
          return [n >> 8, n & 255];
        };
        const act = dtcList("dtcs");
        switch (p) {
          case 0x01:
            return [0x41, p, (act.length ? 0x80 : 0) | Math.min(127, act.length), 0x07, 0x65, 0x00];
          case 0x03:
            return [0x41, p, engine() ? 0x02 : 0x01, 0x00];
          case 0x04:
            return [0x41, p, b1((V.load * 255) / 100)];
          case 0x05:
            return [0x41, p, b1(V.coolant + 40)];
          case 0x0b:
            return [0x41, p, b1(V.map)];
          case 0x0c:
            return [0x41, p, ...b2(rpm * 4)];
          case 0x0d:
            return [0x41, p, b1(v)];
          case 0x0e:
            return [0x41, p, b1((V.timing + 64) * 2)];
          case 0x0f:
            return [0x41, p, b1(V.iat + 40)];
          case 0x10:
            return [0x41, p, ...b2(V.maf * 100)];
          case 0x11:
            return [0x41, p, b1((V.throttle * 255) / 100)];
          case 0x13:
            return [0x41, p, 0x03];
          case 0x1c:
            return [0x41, p, 0x06];
          case 0x1f:
            return [0x41, p, ...b2(V.runtime)];
          case 0x21:
            return [0x41, p, ...b2(act.length ? 137 : 0)];
          case 0x2f:
            return [0x41, p, b1((fuel * 255) / 100)];
          case 0x31:
            return [0x41, p, ...b2(2840)];
          case 0x33:
            return [0x41, p, 101];
          case 0x42:
            return [0x41, p, ...b2(volts * 1000)];
          case 0x46:
            return [0x41, p, b1(V.ambient + 40)];
          case 0x49:
            return [0x41, p, b1(((V.pedal * 0.82 + 14) * 255) / 100)];
          case 0x5a:
            return [0x41, p, b1((V.pedal * 255) / 100)];
          case 0x5c:
            return [0x41, p, b1(V.oil + 40)];
          case 0x5e:
            return [0x41, p, ...b2(V.lph * 20)];
          case 0xa6: {
            const n = Math.round(odo * 10) >>> 0;
            return [0x41, p, (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
          }
        }
        return null;
      }
      if (sid === 0x03 || sid === 0x07 || sid === 0x0a) {
        const list = sid === 0x03 ? dtcList("dtcs") : sid === 0x07 ? dtcList("pendingDtcs") : [];
        return [sid + 0x40, list.length, ...list.flat()];
      }
      if (sid === 0x04) {
        ctx.setProp("dtcs", "");
        ctx.log("◀ service 04: DTCs cleared, MIL off", "rx");
        return [0x44];
      }
      if (sid === 0x09) {
        const p = payload[1];
        if (p === 0x00) return [0x49, 0x00, 0x54, 0x40, 0x00, 0x00];
        if (p === 0x02) return [0x49, 0x02, 0x01, ...String(ctx.prop("vin") || VIN_DEFAULT).padEnd(17, "0").slice(0, 17).split("").map((c) => c.charCodeAt(0))];
        if (p === 0x04) return [0x49, 0x04, 0x01, ..."8965133540  0000".split("").map((c) => c.charCodeAt(0))];
        if (p === 0x0a) return [0x49, 0x0a, 0x01, ..."ECM\u0000-EngineControl".padEnd(20, "\u0000").slice(0, 20).split("").map((c) => c.charCodeAt(0))];
        return null;
      }
      return functional ? null : [0x7f, sid, 0x11];
    };

    const describe = (payload: number[]) => {
      if (payload[0] === 0x41) {
        const p = payload[1];
        const d = payload.slice(2);
        if (p % 0x20 === 0) return `supported PIDs ${hx(p + 1)}–${hx(p + 0x20)}`;
        const names: Record<number, string> = {
          0x01: `MIL ${d[0] & 0x80 ? "ON" : "off"}, ${d[0] & 0x7f} DTC`,
          0x04: `load ${((d[0] * 100) / 255).toFixed(0)}%`,
          0x05: `coolant ${d[0] - 40} °C`,
          0x0b: `MAP ${d[0]} kPa`,
          0x0c: `RPM ${((d[0] * 256 + d[1]) / 4).toFixed(0)}`,
          0x0d: `speed ${d[0]} km/h`,
          0x0e: `timing ${(d[0] / 2 - 64).toFixed(1)}°`,
          0x0f: `IAT ${d[0] - 40} °C`,
          0x10: `MAF ${((d[0] * 256 + d[1]) / 100).toFixed(2)} g/s`,
          0x11: `throttle ${((d[0] * 100) / 255).toFixed(0)}%`,
          0x1f: `run time ${d[0] * 256 + d[1]} s`,
          0x2f: `fuel ${((d[0] * 100) / 255).toFixed(0)}%`,
          0x42: `module ${((d[0] * 256 + d[1]) / 1000).toFixed(2)} V`,
          0x46: `ambient ${d[0] - 40} °C`,
          0x5a: `pedal ${((d[0] * 100) / 255).toFixed(0)}%`,
          0x5c: `oil ${d[0] - 40} °C`,
          0x5e: `fuel rate ${((d[0] * 256 + d[1]) / 20).toFixed(2)} L/h`,
          0xa6: `odometer ${(((d[0] << 24) | (d[1] << 16) | (d[2] << 8) | d[3]) / 10).toFixed(1)} km`,
        };
        return names[p] ?? `PID ${hx(p)}`;
      }
      if (payload[0] === 0x43 || payload[0] === 0x47) return `${payload[1]} ${payload[0] === 0x43 ? "stored" : "pending"} DTC(s)`;
      if (payload[0] === 0x49 && payload[1] === 0x02) return `VIN ${String.fromCharCode(...payload.slice(3))}`;
      if (payload[0] === 0x7f) return `negative response (service ${hx(payload[1])} not supported)`;
      return "";
    };

    const respId = () => (ext29() ? 0x18daf110 : 0x7e8);
    const physId = () => (ext29() ? 0x18da10f1 : 0x7e0);
    const pad = (d: number[]) => [...d, ...Array(8 - d.length).fill(0x55)].slice(0, 8);

    const queueResponse = (payload: number[], reqText: string) => {
      const now = ctx.now();
      const at = now + 6 + Math.random() * 8;
      const id = respId();
      const ext = ext29();
      const kbps = busKbps();
      const desc = describe(payload);
      const key = payload[0] === 0x41 ? `p${payload[1]}` : `s${payload[0]}`;
      if (payload.length <= 7) {
        const d = pad([payload.length, ...payload]);
        outq.push({ at, frame: { id, ext, rtr: false, d, kbps } });
        log(key, `◀ ${reqText} → ▶ ${hx(id, ext ? 8 : 3)} ${fmtData(d.slice(0, payload.length + 1))}${desc ? ` (${desc})` : ""}`, "tx", payload[0] !== 0x41 || payload[1] % 0x20 === 0);
        return;
      }
      // ISO-TP first frame, then wait for the tester's flow control
      const len = payload.length;
      const ff = [0x10 | ((len >> 8) & 0x0f), len & 0xff, ...payload.slice(0, 6)];
      const rest: number[][] = [];
      let seq = 1;
      for (let i = 6; i < len; i += 7) {
        rest.push(pad([0x20 | (seq & 0x0f), ...payload.slice(i, i + 7)]));
        seq++;
      }
      outq.push({ at, frame: { id, ext, rtr: false, d: ff, kbps } });
      iso = { id, ext, frames: rest, seq: 0, waitFc: true, fcDeadline: at + 1000, stMin: 0, nextAt: 0 };
      ctx.log(`◀ ${reqText} → ▶ ${hx(id, ext ? 8 : 3)} first frame (${len} bytes, ${rest.length} consecutive frames follow after flow control)${desc ? ` · ${desc}` : ""}`, "tx");
    };

    const emit = (f: CanFrame) => {
      if (!busNodes(ctx).length) return false;
      return sendOnBus(ctx, f);
    };

    // ------------------------------------------------------------- J1939
    const j1939Schedule: [string, number, () => CanFrame][] = [];
    const jf = (id: number, d: number[]): CanFrame => ({ id, ext: true, rtr: false, d: pad(d.map((x) => x & 255)), kbps: busKbps() });
    const le16 = (x: number) => {
      const n = clamp(Math.round(x), 0, 0xfaff);
      return [n & 255, n >> 8];
    };
    const le32 = (x: number) => {
      const n = Math.max(0, Math.min(0xfaffffff, Math.round(x))) >>> 0;
      return [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
    };
    const k = (c: number) => (c + 273) / 0.03125;
    j1939Schedule.push(
      ["EEC1", 50, () => jf(0x0cf00400, [0xf0, 0x7d, 125 + Math.round(values().load * 0.8), ...le16(rpm / 0.125), 0x00, 0xff, 0xff])],
      ["EEC2", 50, () => jf(0x0cf00300, [0xf1, Math.round(values().pedal / 0.4), Math.round(values().load), 0xff, 0xff, 0xff, 0xff, 0xff])],
      ["CCVS", 100, () => jf(0x18fef100, [v < 0.5 ? 0x07 : 0x03, ...le16(v * 256), accel < -1.5 ? 0x10 | 0xcf : 0xcf, 0xff, 0xff, 0xff, 0xff])],
      ["ETC2", 100, () => jf(0x18f00503, [0xff, 0xff, 0xff, gear === "P" ? 251 : gear === "N" ? 125 : 125 + Number(gear.replace(/\D/g, "") || 0), 0xff, 0xff, 0xff, 0xff])],
      ["LFE", 100, () => jf(0x18fef200, [...le16(values().lph / 0.05), ...le16(v > 3 ? (v / Math.max(values().lph, 0.5)) * 512 : 0), 0xff, 0xff, 0xff, 0xff])],
      ["IC1", 500, () => jf(0x18fef600, [0xff, Math.round((values().map - 100) / 2 + 50), Math.round(values().iat + 40), 0xff, 0xff, 0xff, 0xff, 0xff])],
      ["EFLP1", 500, () => jf(0x18feef00, [0xff, 0xff, Math.round(82 / 0.4), Math.round((engine() ? 300 + rpm * 0.12 : 0) / 4), 0xff, 0xff, 0xff, 0xff])],
      ["ET1", 1000, () => jf(0x18feee00, [Math.round(values().coolant + 40), Math.round(values().coolant + 2 + 40), ...le16(k(values().oil)), 0xff, 0xff, 0xff, 0xff])],
      ["DD", 1000, () => jf(0x18fefc17, [0xff, Math.round(fuel / 0.4), 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])],
      ["HOURS", 1000, () => jf(0x18fee500, [...le32((Number(ctx.prop("odometer")) / 45 + values().runtime / 3600) / 0.05), 0xff, 0xff, 0xff, 0xff])],
      ["VDHR", 1000, () => jf(0x18fec1ee, [...le32(odo / 0.005), 0xff, 0xff, 0xff, 0xff])],
      ["VEP1", 1000, () => jf(0x18fef700, [0xff, 0xff, 0xff, 0xff, ...le16(volts / 0.05), 0xff, 0xff])],
      ["AMB", 1000, () => jf(0x18fef500, [0xc9, ...le16(k(22)), ...le16(k(values().ambient)), 0xff, 0xff, 0xff])],
      // TPMS (PGN 65268 "TIRE" from the tire-pressure controller, SA 0x33): one wheel per frame.
      // Tire location = axle << 4 | position, positions counted left → right (front 0–1, dual rear 0–3).
      [
        "TIRE",
        250,
        () => {
          const w = TRUCK_WHEELS[tireIdx++ % TRUCK_WHEELS.length];
          const cold = Number(ctx.prop("tirePsi")) || 105;
          const leak = ctx.prop<string>("puncture") === w.key;
          const psi = (leak ? cold * 0.55 : cold) * (1 + Math.min(v, 90) / 2000) + gauss() * 0.4;
          const temp = values().ambient + 4 + Math.min(v, 100) * 0.18 + (leak ? 14 : 0);
          return jf(0x18fef433, [(w.axle << 4) | w.pos, Math.round((psi / 0.145038) / 4), ...le16(k(temp)), leak ? 0xd8 : 0xc0, 0xff, 0xff, 0xff]);
        },
      ],
    );

    const sendDm1 = () => {
      const spns = parseSpns(String(ctx.prop("dtcs") ?? ""));
      const lamp = spns.length ? 0x40 : 0x00;
      const dtcBytes = (spn: number, fmi: number) => [spn & 255, (spn >> 8) & 255, ((spn >> 16) << 5) | (fmi & 0x1f), 0x01];
      if (spns.length <= 1) {
        const d = spns.length ? [lamp, 0xff, ...dtcBytes(spns[0][0], spns[0][1]), 0xff, 0xff] : [0x00, 0xff, 0x00, 0x00, 0x00, 0x00, 0xff, 0xff];
        emit(jf(0x18feca00, d));
        return;
      }
      const payload = [lamp, 0xff, ...spns.flatMap(([s, f]) => dtcBytes(s, f))];
      const packets = Math.ceil(payload.length / 7);
      const frames: CanFrame[] = [jf(0x1cecff00, [32, payload.length & 255, payload.length >> 8, packets, 0xff, 0xca, 0xfe, 0x00])];
      for (let i = 0; i < packets; i++) {
        const chunk = payload.slice(i * 7, i * 7 + 7);
        while (chunk.length < 7) chunk.push(0xff);
        frames.push(jf(0x1cebff00, [i + 1, ...chunk]));
      }
      bam = { frames, nextAt: ctx.now() };
    };

    // ------------------------------------------------------------- physics
    const updateDrive = (dt: number) => {
      const now = ctx.now();
      const eng = engine();
      if (eng && !wasEngine) {
        crankUntil = now + 900;
        runSince = now + 900;
        ctx.log(`engine cranking… supply sags to ${(9.6 * (truck() ? 2 : 1)).toFixed(1)} V`, "evt");
        ctx.click("tick", 0.4);
      }
      if (!eng && wasEngine) {
        runSince = 0;
        ctx.log("engine stopped", "evt");
      }
      wasEngine = eng;
      const cranking = crankUntil > now;
      const hard = !!ctx.prop<boolean>("hardBrake");
      flooring = eng && !cranking && !hard && !!ctx.prop<boolean>("floorIt");
      const lim = (STYLES[String(ctx.prop("style"))] ?? STYLES.normal)[truck() ? "truck" : "car"];
      let target = eng && !cranking ? clamp(Number(ctx.prop("speed")) || 0, 0, 220) : 0;
      let aMax = lim[0];
      let bMax = eng ? lim[1] : 1.2; // engine off: the car rolls to a stop
      if (flooring) {
        // full throttle: traction-limited from a standstill, power-limited (≈ P / m·v) at speed
        target = truck() ? 110 : 220;
        aMax = truck() ? 1.6 * clamp(1 - v / 120, 0.1, 1) : 4.6 * clamp(1 - v / 240, 0.15, 1);
      }
      if (hard) {
        target = 0;
        bMax = truck() ? 5.4 : 8.2; // ABS keeps the tyres at peak grip
      }
      const sec = dt / 1000;
      const dv = target - v;
      const a = clamp(dv / 3.6 / Math.max(sec, 0.001), -bMax, aMax);
      const step = Math.abs(dv) < 0.05 ? dv : clamp(a * sec * 3.6, -Math.abs(dv), Math.abs(dv));
      v = Math.max(0, v + step);
      const aNow = Math.abs(dv) < 0.05 ? 0 : a;
      accel += (aNow - accel) * Math.min(1, sec * 6);
      // gearbox + rpm
      const idle = (truck() ? 620 : 760) + (Number(ctx.prop("coolant")) < 50 ? 250 : 0);
      const factors = truck() ? [60, 42, 30, 22, 16, 12.5, 10.5, 9] : [105, 62, 42, 32, 26, 22];
      const step2 = truck() ? 12 : 20;
      let gi = 0;
      if (v >= 1) gi = Math.min(factors.length - 1, Math.floor(v / step2));
      gear = !ign() ? "P" : !eng ? "P" : v < 1 ? (accel > 0.1 ? "D1" : "D") : `D${gi + 1}`;
      const override = Number(ctx.prop("rpm")) || 0;
      const kick = flooring ? (truck() ? 600 : 1800) : accel > 0.3 ? 250 : 0; // kick-down holds a lower gear
      const auto = !eng ? 0 : cranking ? 220 : Math.min(truck() ? 2400 : 6800, Math.max(idle, v >= 1 ? v * factors[gi] + kick : idle + (flooring ? 1500 : 0)));
      const tgt = eng && override > 0 && !cranking ? override : auto;
      rpm += (tgt - rpm) * Math.min(1, sec * 4);
      if (!eng && rpm < 30) rpm = 0;
      rpm = Math.max(0, rpm + (eng ? gauss() * 6 : 0));
      // distance and fuel
      odo += (v * dt) / 3600000;
      const V = values();
      fuel = Math.max(0, fuel - (V.lph * dt) / 3600000 / (truck() ? 400 : 43) * 100);
      // supply
      const nv = supplyV();
      if (Math.abs(nv - volts) > 0.01) {
        volts = nv;
        ctx.invalidate();
      }
      // cornering: curvature from the steering wheel or a sharp-turn button, a = v² · κ, capped by grip
      const ms = v / 3.6;
      const sharp = ctx.prop<boolean>("turnRight") ? 1 : ctx.prop<boolean>("turnLeft") ? -1 : 0;
      const kappa = sharp ? sharp / SHARP_TURN_RADIUS : clamp(Number(ctx.prop("steer")) || 0, -100, 100) / 100 / (truck() ? 12 : 6);
      const grip = truck() ? 3.5 : 8.0;
      let aLat = ms * ms * kappa;
      if (Math.abs(aLat) > grip) {
        aLat = Math.sign(aLat) * grip;
        log("grip", `tyres at the grip limit (${(grip / 9.81).toFixed(2)} g) — ${truck() ? "rollover risk, the driver eases off" : "the car understeers, ESC brakes a wheel"}`, "warn");
      }
      latA += (aLat - latA) * Math.min(1, sec * 5); // steering + body roll build up in ~0.2 s
      const yawCw = ms > 0.3 ? latA / ms : 0; // rad/s, + = clockwise (right)
      turned = (((turned + (yawCw * sec * 180) / Math.PI) % 360) + 360) % 360;
      vehicleMotion.set(ctx.id, { at: performance.now(), accelLong: accel, accelLat: latA, yawRate: (-yawCw * 180) / Math.PI, turned, speedKmh: v, engine: eng, ignition: ign() });
    };

    return {
      start() {
        v = 0;
        rpm = 0;
        accel = 0;
        latA = 0;
        turned = 0;
        flooring = false;
        odo = Number(ctx.prop("odometer")) || 0;
        fuel = Number(ctx.prop("fuel")) || 0;
        runSince = 0;
        crankUntil = 0;
        wasEngine = engine();
        if (wasEngine) runSince = ctx.now() - 60000;
        volts = supplyV();
        outq.length = 0;
        iso = null;
        bam = null;
        due.clear();
        lastVisKey = "";
      },
      drive(pin: string) {
        if (pin === "+12V") return { v: volts || supplyV(), strength: 3, r: 0.02, kind: "supply" as const, src: truck() ? "truck battery" : "car battery" };
        if (pin === "GND") return { v: 0, strength: 3, r: 0, kind: "supply" as const, src: "chassis" };
        if (pin === "IGN") return ign() ? { v: (volts || supplyV()) - 0.15, strength: 3, r: 0.5, kind: "supply" as const, src: "ignition fuse" } : null;
        return null;
      },
      onChange() {
        swappedCheck(ctx);
        if (!volts) volts = supplyV();
        const truckMismatch = truck() && isObd();
        ctx.problem("proto", truckMismatch ? "Truck selected with an OBD-II protocol — heavy trucks normally use J1939 (250k on the black Deutsch connector)." : null, "info");
      },
      onProp(key: string) {
        if (key === "odometer") odo = Number(ctx.prop("odometer")) || 0;
        if (key === "fuel") fuel = Number(ctx.prop("fuel")) || 0;
        if (key === "ignition") ctx.log(`ignition ${ign() ? "ON — ECUs wake up" : "OFF — ECUs go to sleep, bus goes quiet"}`, "evt");
        if (key === "hardBrake" || key === "floorIt") {
          const on = !!ctx.prop<boolean>(key);
          const kmh = Math.round(v);
          if (on && key === "hardBrake") ctx.log(`HARD BRAKE at ${kmh} km/h — ABS stop, ~${((truck() ? 5.4 : 8.2) / 9.81).toFixed(2)} g`, "evt");
          else if (on) ctx.log(engine() ? `floor it — full throttle from ${kmh} km/h` : "floor it — but the engine isn't running", "evt");
          else {
            ctx.log(`${key === "hardBrake" ? "brake" : "throttle"} released at ${kmh} km/h — driver holds this speed`, "evt");
            ctx.setProp("speed", kmh);
          }
        }
        if ((key === "turnLeft" || key === "turnRight") && ctx.prop<boolean>(key)) {
          const ms = v / 3.6;
          const a = Math.min(truck() ? 3.5 : 8, (ms * ms) / SHARP_TURN_RADIUS);
          ctx.log(`sharp turn ${key === "turnLeft" ? "left" : "right"} — ${SHARP_TURN_RADIUS} m bend at ${Math.round(v)} km/h → ${a.toFixed(1)} m/s² sideways (${(a / 9.81).toFixed(2)} g)`, "evt");
        }
        if (key === "kind" || key === "protocol" || key === "ignition" || key === "engine") ctx.invalidate();
      },
      canBus(frame: CanFrame, fromId: string): boolean {
        void fromId;
        if (!ign()) return false; // ECUs asleep: nobody ACKs
        if (frame.kbps !== busKbps()) {
          misLog("rate", `frame at ${frame.kbps} kbit/s on a ${busKbps()} kbit/s bus → bit errors, error frames, no ACK`, "warn");
          return false;
        }
        lastBusAt = ctx.now();
        if (!isObd() || frame.ext !== ext29()) return true; // ACKed, not for us
        const fn = ext29() ? 0x18db33f1 : 0x7df;
        const d = frame.d;
        const pci = d[0] >> 4;
        if (frame.id === physId() && pci === 3) {
          if (iso && iso.waitFc) {
            const fs = d[0] & 0x0f;
            if (fs === 0) {
              iso.waitFc = false;
              iso.stMin = d[2] <= 0x7f ? d[2] : 1;
              iso.nextAt = ctx.now() + Math.max(1, iso.stMin);
              ctx.log(`◀ ${hx(frame.id, frame.ext ? 8 : 3)} flow control: clear to send (STmin ${iso.stMin} ms)`, "rx");
            } else if (fs === 1) iso.fcDeadline = ctx.now() + 1000;
            else iso = null;
          }
          return true;
        }
        if (frame.id !== fn && frame.id !== physId()) return true;
        if (pci !== 0) return true;
        const len = d[0] & 0x0f;
        const payload = d.slice(1, 1 + len);
        const resp = respond(payload, frame.id === fn);
        const reqText = `${hx(frame.id, frame.ext ? 8 : 3)} ${fmtData(d.slice(0, len + 1))}`;
        if (resp) queueResponse(resp, reqText);
        else log(`n${payload[0]}-${payload[1]}`, `◀ ${reqText} (not supported — no answer)`, "rx");
        return true;
      },
      tick(dt: number) {
        updateDrive(dt);
        const now = ctx.now();
        // pending answers
        while (outq.length && outq[0].at <= now) emit(outq.shift()!.frame);
        if (iso) {
          if (iso.waitFc && now > iso.fcDeadline) {
            ctx.log("ISO-TP: no flow control from the tester within 1 s — transfer aborted", "warn");
            iso = null;
          } else if (!iso.waitFc && now >= iso.nextAt) {
            const burst = iso.stMin === 0 ? iso.frames.length : 1;
            for (let i = 0; i < burst && iso.frames.length; i++) emit({ id: iso.id, ext: iso.ext, rtr: false, d: iso.frames.shift()!, kbps: busKbps() });
            iso.nextAt = now + Math.max(1, iso.stMin);
            if (!iso.frames.length) iso = null;
          }
        }
        if (bam && now >= bam.nextAt) {
          emit(bam.frames.shift()!);
          bam.nextAt = now + 50;
          if (!bam.frames.length) bam = null;
        }
        if (ign() && busNodes(ctx).length) {
          if (isObd()) {
            if (ctx.prop<boolean>("broadcast")) {
              const t = due.get("bc") ?? 0;
              if (now >= t) {
                due.set("bc", now + 100);
                const s = Math.round(v * 100);
                const r = Math.round(rpm);
                emit({ id: 0x0b4, ext: false, rtr: false, d: [0, 0, 0, 0, (s >> 8) & 255, s & 255, 0, (0xb4 + s) & 255], kbps: busKbps() });
                emit({ id: 0x1c4, ext: false, rtr: false, d: [(r >> 8) & 255, r & 255, Math.round(values().throttle * 2), 0, 0, 0, 0, 0], kbps: busKbps() });
                emit({ id: 0x3b7, ext: false, rtr: false, d: [engine() ? 1 : 0, 0, 0, 0, 0, 0, 0, 0], kbps: busKbps() });
              }
            }
          } else {
            for (const [name, period, make] of j1939Schedule) {
              const t = due.get(name) ?? 0;
              if (now < t) continue;
              due.set(name, now + period);
              emit(make());
              j1939Count++;
            }
            const t = due.get("DM1") ?? 0;
            if (now >= t && !bam) {
              due.set("DM1", now + 1000);
              sendDm1();
            }
            if (now - j1939LogAt > 5000) {
              j1939LogAt = now;
              ctx.log(
                `▶ J1939 @${busKbps()}k: EEC1 ${Math.round(rpm)} rpm · CCVS ${v.toFixed(1)} km/h · LFE ${values().lph.toFixed(1)} L/h · DD fuel ${fuel.toFixed(0)}% · VEP1 ${volts.toFixed(1)} V (${Math.round(j1939Count / 5)} frames/s)`,
                "tx",
              );
              j1939Count = 0;
            }
          }
        }
        if (now - lastVisAt > 100) {
          lastVisAt = now;
          const mil = isObd() ? dtcList("dtcs").length > 0 : parseSpns(String(ctx.prop("dtcs") ?? "")).length > 0;
          const gforce = Math.round((Math.hypot(accel, latA) / 9.81) * 100) / 100;
          const vis = { live: ctx.running(), gforce, speed: Math.round(v * 10) / 10, rpm: Math.round(rpm / 10) * 10, ign: ign(), eng: engine(), gear, odo: Math.floor(odo), fuel: Math.round(fuel), coolant: Number(ctx.prop("coolant")), volts: Math.round(volts * 10) / 10, mil, bus: now - lastBusAt < 2000 };
          const key = JSON.stringify(vis);
          if (key !== lastVisKey) {
            lastVisKey = key;
            ctx.vis(vis);
          }
        }
      },
      dispose() {
        vehicleMotion.delete(ctx.id);
      },
    } as DeviceModel;
  },
};

// ================================================================= SN65HVD230
const transceiver: PartDef = {
  type: "sn65hvd230",
  name: "CAN Transceiver (SN65HVD230)",
  category: "comms",
  description: "3.3 V CAN transceiver: turns the ESP32's TWAI TX/RX logic signals into the CANH/CANL differential pair. CTX/D ← MCU TX, CRX/R → MCU RX.",
  w: 70,
  h: 60,
  pins: [
    { id: "3V3", label: "3V3", x: 0, y: 10, kind: "power", desc: "3.3 V supply (3.0–3.6 V)" },
    { id: "GND", label: "GND", x: 0, y: 20, kind: "gnd" },
    { id: "CTX", label: "CTX", x: 0, y: 30, kind: "in", desc: "D — driver input, from the MCU's CAN TX (GPIO23)" },
    { id: "CRX", label: "CRX", x: 0, y: 40, kind: "out", desc: "R — receiver output, to the MCU's CAN RX (GPIO19)" },
    { id: "CANH", label: "CANH", x: 70, y: 20, kind: "io", desc: "CAN-H → OBD pin 6" },
    { id: "CANL", label: "CANL", x: 70, y: 30, kind: "io", desc: "CAN-L → OBD pin 14" },
  ],
  props: [{ key: "termination", label: "120 Ω terminator fitted (R2 “121”)", type: "boolean", group: "config", default: true, hint: "The vehicle bus is already terminated at both ends: remove it for in-car use." }],
  specs: { voltage: "3.3 V", current: "≈10 mA", iface: "ISO 11898-2 high-speed CAN, ≤1 Mbit/s" },
  keywords: "can transceiver sn65hvd230 vp230 twai obd",
  render: ({ part, vis }) => (
    <g>
      <Pcb w={70} h={52} y={4} color="#1d4f9e" r={3} />
      <Hole x={62} y={10} r={2.2} />
      <Hole x={62} y={48} r={2.2} />
      <rect x={20} y={16} width={18} height={14} rx={1} fill="#1b1b1b" />
      {[0, 1, 2, 3].map((i) => (
        <g key={i}>
          <rect x={19.6 + i * 4.6} y={13.6} width={1.6} height={2.6} fill="#c8c8c8" />
          <rect x={19.6 + i * 4.6} y={29.8} width={1.6} height={2.6} fill="#c8c8c8" />
        </g>
      ))}
      <Txt x={29} y={23} size={3.2} fill="#9a9a9a">
        VP230
      </Txt>
      {part.props.termination ? <Smd x={50} y={25} w={6} h={3} color="#111" /> : <rect x={47} y={23.5} width={6} height={3} fill="none" stroke="#c9a227" strokeWidth={0.4} />}
      <Txt x={50} y={20} size={2.6} fill="#e5e7eb">
        {part.props.termination ? "121" : "R2 —"}
      </Txt>
      <SmdLed x={30} y={42} on={vis.on ? 1 : 0} color="#ff3b30" w={3} h={2} />
      <SmdLed x={38} y={42} on={vis.act ? 1 : 0} color="#22c55e" w={3} h={2} />
      {[
        ["3V3", 10],
        ["GND", 20],
        ["CTX", 30],
        ["CRX", 40],
      ].map(([l, y]) => (
        <g key={l as string}>
          <PinPad x={0} y={y as number} />
          <Txt x={6} y={y as number} size={3.2} anchor="start">
            {l}
          </Txt>
        </g>
      ))}
      {[
        ["CANH", 20],
        ["CANL", 30],
      ].map(([l, y]) => (
        <g key={l as string}>
          <PinPad x={70} y={y as number} />
          <Txt x={64} y={y as number} size={3.2} anchor="end">
            {l}
          </Txt>
        </g>
      ))}
    </g>
  ),
  model: (ctx) => {
    let pw = { ok: false, v: 0, low: false };
    let actUntil = 0;
    let lastVis = "";
    const flog = throttle(ctx, 1500);
    const vis = () => {
      const k = `${pw.ok}|${ctx.now() < actUntil}`;
      if (k !== lastVis) {
        lastVis = k;
        ctx.vis({ on: pw.ok, act: ctx.now() < actUntil });
      }
    };
    const fmt = (f: CanFrame) => `${fmtId(f)} [${f.d.length}] ${fmtData(f.d)}`;
    return {
      start() {
        actUntil = 0;
        lastVis = "";
      },
      drive(pin: string) {
        if (pin === "CRX" && pw.ok) return { v: 3.3, strength: 2, r: 100, kind: "driver" as const, src: "CAN RX (recessive)" };
        return null;
      },
      onChange() {
        pw = power(ctx, [3.0, 3.6], "3V3", "GND");
        swappedCheck(ctx);
        const wired = busNodes(ctx).length > 0;
        ctx.problem(
          "term",
          ctx.prop("termination") && wired
            ? "The SN65HVD230 module's 120 Ω terminator is still fitted. The vehicle bus already has two, so a third loads it (≈40 Ω): desolder R2 (“121”) as docs/hardware/wiring.md says."
            : null,
          "info",
        );
        vis();
      },
      onProp() {
        ctx.invalidate();
      },
      /** MCU (board runtime) → bus. Returns true when another node ACKed the frame. */
      canFromMcu(frame: CanFrame): boolean {
        if (!pw.ok) {
          flog("off", `TX ${fmt(frame)} — transceiver unpowered (PERIPH_3V3 off?), nothing reaches the bus`, "warn");
          return false;
        }
        const nodes = busNodes(ctx);
        if (!nodes.length) {
          flog("alone", `TX ${fmt(frame)} — no other node on CANH/CANL, nobody ACKs (TX error counter rises)`, "warn");
          return false;
        }
        actUntil = ctx.now() + 60;
        vis();
        const acked = sendOnBus(ctx, frame);
        flog("tx", `▶ ${fmt(frame)} @${frame.kbps}k${acked ? "" : " — no ACK"}`, "tx");
        return acked;
      },
      /** bus → MCU */
      canBus(frame: CanFrame, fromId: string): boolean {
        void fromId;
        if (!pw.ok) return false;
        let acked = false;
        let any = false;
        for (const p of ctx.peers("CRX")) {
          const fn = p.model.canToMcu as ((f: CanFrame) => boolean | void) | undefined;
          if (typeof fn !== "function") continue;
          any = true;
          const r = fn.call(p.model, frame);
          acked = r === undefined ? true : !!r || acked;
        }
        actUntil = ctx.now() + 60;
        flog("rx", `◀ ${fmt(frame)} @${frame.kbps}k${any ? "" : " (CRX not connected to an MCU)"}`, "rx");
        return any && acked;
      },
      tick() {
        vis();
      },
    } as DeviceModel;
  },
};

// ======================================================================= PC817
const pc817: PartDef = {
  type: "pc817",
  name: "Optocoupler (PC817)",
  category: "prototyping",
  description: "Galvanic isolation: current through the LED (pins 1–2) turns on the phototransistor (pins 4–3). Used to read the 12/24 V ignition wire safely.",
  w: 30,
  h: 10,
  pad: { t: 8, b: 8 },
  pins: [
    { id: "A", label: "1", x: 0, y: 0, kind: "passive", desc: "Pin 1 · LED anode (+, through 4.7 kΩ from IGN)" },
    { id: "K", label: "2", x: 0, y: 10, kind: "passive", desc: "Pin 2 · LED cathode (−)" },
    { id: "E", label: "3", x: 30, y: 10, kind: "passive", desc: "Pin 3 · emitter (→ GPIO39 with 10 kΩ to GND)" },
    { id: "C", label: "4", x: 30, y: 0, kind: "passive", desc: "Pin 4 · collector (→ 3V3)" },
  ],
  specs: { extra: [["LED Vf", "1.2 V, 50 mA max"], ["CTR", "50–600 %"], ["Isolation", "5 kV"]] },
  keywords: "pc817 optocoupler opto isolator ignition",
  render: ({ vis }) => (
    <g>
      <rect x={4} y={-6} width={22} height={22} rx={1.5} fill="#f4f1ea" stroke="#bbb" strokeWidth={0.5} />
      <circle cx={8} cy={-2} r={1.3} fill="#999" />
      <Txt x={15} y={5} size={3.6} fill="#333" weight={700}>
        PC817
      </Txt>
      {vis.on && <circle cx={15} cy={10.5} r={2} fill="#ff6b6b" opacity={0.8} />}
      {[
        [0, 0],
        [0, 10],
        [30, 10],
        [30, 0],
      ].map(([x, y], i) => (
        <line key={i} x1={x} y1={y} x2={x === 0 ? 4 : 26} y2={y} stroke="#b8bcc2" strokeWidth={1.3} />
      ))}
    </g>
  ),
  model: (ctx) => {
    let on = false;
    const log = throttle(ctx, 300);
    return {
      start() {
        on = false;
      },
      closed: () => (on ? [["C", "E"]] : []),
      onChange() {
        const a = ctx.sig("A");
        const k = ctx.sig("K");
        let i = 0;
        if (Number.isFinite(a.v) && Number.isFinite(k.v) && a.strength > 0 && k.strength > 0) {
          const r = (Number.isFinite(a.r) ? a.r : 0) + (Number.isFinite(k.r) ? k.r : 0) + 25;
          i = Math.max(0, (a.v - k.v - 1.2) / r);
          ctx.problem("rev", a.v - k.v < -6 ? `PC817 LED reverse-biased by ${(k.v - a.v).toFixed(1)} V (max 6 V) — fit the 1N4148 across it.` : null, "warn");
        }
        ctx.problem("over", i > 0.05 ? `PC817 LED current ≈${Math.round(i * 1000)} mA (max 50 mA). Put 4.7 kΩ (12 V) or 10 kΩ (24 V) in series.` : null, "error");
        const next = i > 0.0005;
        if (next !== on) {
          on = next;
          log("s", on ? `LED on (${(i * 1000).toFixed(1)} mA) → transistor conducts (C–E closed)` : "LED off → transistor off", "evt", true);
          ctx.vis({ on });
          ctx.invalidate();
        }
      },
    } as DeviceModel;
  },
};

// ====================================================================== AO3401
const ao3401: PartDef = {
  type: "ao3401",
  name: "P-MOSFET Switch (AO3401A)",
  category: "power",
  description: "P-channel MOSFET (SOT-23 on a DIP adapter) as a high-side switch: source to 3V3, drain to the load. Pulling the gate LOW switches the load on.",
  w: 20,
  h: 30,
  pad: { l: 6, r: 6, t: 2 },
  pins: [
    { id: "G", label: "G", x: 0, y: 30, kind: "in", desc: "Gate — LOW (≥1 V below source) = on; 100 kΩ pull-up to source keeps it off" },
    { id: "S", label: "S", x: 10, y: 30, kind: "passive", desc: "Source → 3V3 (always on)" },
    { id: "D", label: "D", x: 20, y: 30, kind: "passive", desc: "Drain → switched rail (PERIPH_3V3)" },
  ],
  specs: { extra: [["Vgs(th)", "−0.5 … −1.3 V"], ["Rds(on)", "≈50 mΩ @ −4.5 V"], ["Id", "−4 A"]] },
  keywords: "mosfet p-channel ao3401 high side switch",
  render: ({ vis }) => (
    <g>
      <rect x={-6} y={0} width={32} height={22} rx={1.5} fill="#1f6f3a" />
      <rect x={4} y={5} width={12} height={8} rx={0.8} fill="#1b1b1b" />
      <rect x={6} y={3} width={2} height={2} fill="#c8c8c8" />
      <rect x={12} y={3} width={2} height={2} fill="#c8c8c8" />
      <rect x={9} y={13} width={2} height={2} fill="#c8c8c8" />
      <Txt x={10} y={9} size={2.6} fill="#9a9a9a">
        A19T
      </Txt>
      <circle cx={21} cy={5} r={1.6} fill={vis.on ? "#22c55e" : "#14532d"} />
      {[0, 10, 20].map((x, i) => (
        <g key={x}>
          <line x1={x} y1={22} x2={x} y2={30} stroke="#b8bcc2" strokeWidth={1.3} />
          <Txt x={x} y={18} size={3} fill="#e5e7eb">
            {["G", "S", "D"][i]}
          </Txt>
        </g>
      ))}
    </g>
  ),
  model: (ctx) => {
    let on = false;
    // The design check runs without firmware, so a gate driven by an MCU pin never goes LOW there.
    // Whether the rail comes on is the firmware's call: check the wiring behind it as if it were on.
    const firmwareSwitched = () => ctx.analysis() && ctx.peers("G").some((p) => p.board);
    return {
      start() {
        on = firmwareSwitched();
      },
      closed: () => (on ? [["S", "D"]] : []),
      onChange() {
        const g = ctx.sig("G");
        const s = ctx.sig("S");
        const next = firmwareSwitched() || (g.strength > 0 && s.strength > 0 && Number.isFinite(g.v) && Number.isFinite(s.v) && g.v < s.v - 1.0);
        ctx.problem("float", g.strength === 0 && s.strength > 0 ? "AO3401 gate is floating: add the 100 kΩ pull-up from gate to source so the rail stays off at boot / in deep sleep." : null, "warn");
        if (next !== on) {
          on = next;
          ctx.log(on ? `gate ${g.v.toFixed(2)} V (Vgs ${(g.v - s.v).toFixed(2)} V) → ON, drain rail powered` : `gate ${Number.isFinite(g.v) ? g.v.toFixed(2) + " V" : "floating"} → OFF, drain rail unpowered`, "evt");
          ctx.vis({ on });
          ctx.invalidate();
        }
      },
    } as DeviceModel;
  },
};

// =============================================================== Buck converter
const buck: PartDef = {
  type: "buck-converter",
  name: "DC-DC Buck (8–40 V → 5 V)",
  category: "power",
  description: "Automotive step-down converter: 8–40 V in (12 V car, 24 V truck), 5 V 3 A out for the LilyGO board's 5V input. Inputs share ground with outputs.",
  w: 100,
  h: 60,
  pins: [
    { id: "VIN+", label: "IN+", x: 0, y: 20, kind: "power", desc: "Input + (8–40 V, after the fuse + SS54)" },
    { id: "VIN-", label: "IN−", x: 0, y: 40, kind: "gnd", desc: "Input − (vehicle ground)" },
    { id: "OUT+", label: "OUT+", x: 100, y: 20, kind: "power", desc: "5.0 V output (3 A)" },
    { id: "OUT-", label: "OUT−", x: 100, y: 40, kind: "gnd", desc: "Output − (same as input −)" },
  ],
  internal: [["VIN-", "OUT-"]],
  specs: { voltage: "8–40 V in, 5 V out", current: "3 A out · ≈1 mA no-load", extra: [["Efficiency", "≈92 %"]] },
  keywords: "buck converter dc-dc step down regulator 12v 24v 5v",
  render: ({ vis }) => (
    <g>
      <rect x={0} y={4} width={100} height={52} rx={4} fill="#111" stroke="#000" />
      <rect x={8} y={10} width={84} height={40} rx={3} fill="#1f2937" />
      <Txt x={50} y={22} size={5} fill="#e5e7eb" weight={700}>
        DC-DC 5V 3A
      </Txt>
      <Txt x={50} y={31} size={3.6} fill="#9ca3af">
        IN 8–40V · potted
      </Txt>
      <Txt x={50} y={42} size={5} fill={vis.out ? "#22c55e" : "#4b5563"} weight={700}>
        {vis.out ? `${Number(vis.out).toFixed(2)} V` : "— V"}
      </Txt>
      <SmdLed x={86} y={14} on={vis.out ? 1 : 0} color="#ef4444" w={3} h={2} />
      {[
        ["VIN+", 0, 20, "#e53935"],
        ["VIN-", 0, 40, "#212121"],
        ["OUT+", 100, 20, "#e53935"],
        ["OUT-", 100, 40, "#212121"],
      ].map(([id, x, y, c]) => (
        <g key={id as string}>
          <line x1={x as number} y1={y as number} x2={(x as number) === 0 ? 8 : 92} y2={y as number} stroke={c as string} strokeWidth={2} />
          <PinPad x={x as number} y={y as number} />
        </g>
      ))}
    </g>
  ),
  model: (ctx) => {
    let out = 0;
    let burnt = false;
    let over = 0;
    return {
      start() {
        out = 0;
        burnt = false;
        over = 0;
      },
      drive(pin: string) {
        if (pin !== "OUT+" || out < 0.3 || burnt) return null;
        const g = ctx.sig("VIN-");
        return { v: out + (Number.isFinite(g.v) ? g.v : 0), strength: 3, r: 0.05, kind: "supply" as const, src: "buck 5 V" };
      },
      onChange() {
        const vin = ctx.supply("VIN+", "VIN-");
        if (vin > 42) {
          over++;
          if (over > 3 && ctx.running() && !burnt) {
            burnt = true;
            ctx.problem("burnt", `Buck converter destroyed: ${vin.toFixed(1)} V on its 40 V input (use a 60 V-rated module on 24 V trucks).`, "error");
            ctx.click("pop", 0.6);
          }
        } else over = 0;
        if (vin > 40.3) ctx.problem("ov", `${vin.toFixed(1)} V exceeds the converter's 40 V input rating.`, "error");
        else ctx.problem("ov", null);
        if (vin < 0.5) ctx.problem("power", `${ctx.def.name}: no input — connect IN+ to the fused vehicle supply and IN− to ground.`, vin === 0 && ctx.sig("VIN+").strength === 0 ? "info" : "warn");
        else if (vin < 7) ctx.problem("power", `Input ${vin.toFixed(1)} V is below the 7 V dropout: the 5 V output sags.`, "warn");
        else ctx.problem("power", null);
        const next = burnt ? 0 : vin >= 7 ? 5.02 : vin > 2 ? Math.max(0, vin - 1.6) : 0;
        if (Math.abs(next - out) > 0.01) {
          out = next;
          ctx.log(out ? `IN ${vin.toFixed(1)} V → OUT ${out.toFixed(2)} V` : "output off", "evt");
          ctx.vis({ out });
          ctx.invalidate();
        }
      },
    } as DeviceModel;
  },
};

export const vehicleParts: PartDef[] = [vehicle, transceiver, pc817, ao3401, buck];

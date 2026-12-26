import type { PartDef, Signal } from "@/lib/types";
import { HeaderStrip, Hole, Pcb, PinPad, SmdLed, Txt } from "./svg";
import { throttle } from "./kit";

const live = (s: Signal) => s.strength > 0 && Number.isFinite(s.v);

// =================================================================== BATTERY
const KINDS: Record<string, { v: number; label: string }> = {
  "9V": { v: 9, label: "9 V battery" },
  "4xAA": { v: 6, label: "4 × AA pack (6 V)" },
  "18650": { v: 3.7, label: "18650 Li-ion (3.7 V)" },
  "12V": { v: 12, label: "12 V DC adapter" },
};

function Leads() {
  return (
    <g>
      <path d="M50 80 C 50 70, 44 66, 40 60" stroke="#d32f2f" strokeWidth={2} fill="none" />
      <path d="M70 80 C 70 70, 76 66, 80 60" stroke="#212121" strokeWidth={2} fill="none" />
      <rect x={47.5} y={75} width={5} height={5} fill="#c9a227" />
      <rect x={67.5} y={75} width={5} height={5} fill="#c9a227" />
    </g>
  );
}

function BatteryArt({ kind, on }: { kind: string; on: boolean }) {
  switch (kind) {
    case "4xAA":
      return (
        <g>
          <rect x={8} y={2} width={104} height={58} rx={3} fill="#1b1b1b" />
          {[0, 1, 2, 3].map((i) => (
            <g key={i}>
              <rect x={14} y={6 + i * 13.5} width={92} height={11} rx={5.5} fill="#2b2b2b" stroke="#000" strokeWidth={0.4} />
              <rect x={i % 2 ? 14 : 84} y={6 + i * 13.5} width={22} height={11} rx={5} fill="#b87333" />
              <Txt x={60} y={11.5 + i * 13.5} size={4} fill="#ddd">
                {i % 2 ? "− AA 1.5V +" : "+ AA 1.5V −"}
              </Txt>
            </g>
          ))}
        </g>
      );
    case "18650":
      return (
        <g>
          <rect x={6} y={10} width={108} height={44} rx={3} fill="#1b1b1b" />
          <rect x={14} y={16} width={88} height={32} rx={6} fill="#2e7dd7" />
          <rect x={14} y={16} width={88} height={32} rx={6} fill="url(#pcbSheen)" />
          <rect x={102} y={26} width={6} height={12} rx={1.5} fill="url(#steel)" />
          <Txt x={58} y={27} size={6} weight={800} fill="#fff">
            18650
          </Txt>
          <Txt x={58} y={37} size={4} fill="#e3f2fd">
            3.7V 2600mAh
          </Txt>
        </g>
      );
    case "12V":
      return (
        <g>
          <rect x={6} y={4} width={64} height={48} rx={4} fill="#202020" />
          <rect x={6} y={4} width={64} height={48} rx={4} fill="url(#pcbSheen)" />
          <Txt x={38} y={20} size={6.5} weight={800} fill="#eee">
            12V 2A
          </Txt>
          <Txt x={38} y={31} size={3.6} fill="#aaa">
            DC ADAPTER
          </Txt>
          <path d="M70 28 C 90 28, 96 40, 94 50" stroke="#111" strokeWidth={3} fill="none" />
          <rect x={84} y={46} width={22} height={14} rx={2} fill="#1f6fd1" />
          <Txt x={95} y={53} size={3.4} fill="#fff">
            + −
          </Txt>
        </g>
      );
    default:
      return (
        <g>
          <rect x={24} y={12} width={88} height={44} rx={3} fill="#263238" />
          <rect x={56} y={12} width={56} height={44} rx={3} fill="#f57c00" />
          <rect x={24} y={12} width={88} height={44} rx={3} fill="url(#pcbSheen)" />
          <Txt x={84} y={28} size={10} weight={900} fill="#fff">
            9V
          </Txt>
          <Txt x={84} y={42} size={3.6} fill="#fff3e0">
            ALKALINE
          </Txt>
          <rect x={12} y={18} width={12} height={32} rx={2} fill="#111" />
          <circle cx={18} cy={26} r={4} fill="url(#steel)" />
          <path d="M14 42 l4 -4 l4 4 l-4 4 Z" fill="url(#steel)" />
          <Txt x={40} y={34} size={7} weight={800} fill={on ? "#ffcc80" : "#90a4ae"}>
            {on ? "ON" : "OFF"}
          </Txt>
        </g>
      );
  }
}

const battery: PartDef = {
  type: "battery",
  name: "Battery / Power Supply",
  category: "power",
  description: "External power source with red (+) and black (−) leads: 9 V battery, 4×AA pack, 18650 Li-ion cell or a 12 V adapter. Share its − with the board's GND when the two need to talk.",
  w: 120,
  h: 80,
  pins: [
    { id: "+", label: "+", x: 50, y: 80, kind: "power", desc: "Positive lead (red)" },
    { id: "-", label: "−", x: 70, y: 80, kind: "gnd", desc: "Negative lead (black)" },
  ],
  props: [
    {
      key: "kind",
      label: "Type",
      type: "select",
      group: "config",
      default: "9V",
      options: Object.entries(KINDS).map(([k, v]) => ({ value: k, label: v.label })),
    },
    { key: "on", label: "Power switch", type: "boolean", group: "env", default: true },
  ],
  specs: { voltage: "3.7 / 6 / 9 / 12 V", extra: [["9 V capacity", "≈500 mAh"], ["4×AA capacity", "≈2000 mAh"], ["18650 capacity", "≈2600 mAh"]] },
  keywords: "battery power supply 9v aa 18650 adapter 12v",
  render: ({ part, setProp }) => {
    const kind = String(part.props.kind ?? "9V");
    const on = part.props.on !== false;
    return (
      <g>
        <Leads />
        <BatteryArt kind={kind} on={on} />
        <g
          data-control="1"
          style={{ cursor: "pointer" }}
          onPointerDown={(e) => {
            e.stopPropagation();
            setProp("on", !on);
          }}
        >
          <rect x={2} y={62} width={22} height={11} rx={5.5} fill={on ? "#43a047" : "#757575"} stroke="#222" strokeWidth={0.5} />
          <circle cx={on ? 18.5 : 7.5} cy={67.5} r={4.2} fill="#fafafa" />
          <Txt x={13} y={78} size={3.2} fill="#222">
            {on ? "ON" : "OFF"}
          </Txt>
        </g>
        <Txt x={60} y={70} size={4.4} fill="#1d2a3a">
          {`${KINDS[kind]?.v ?? 9} V`}
        </Txt>
      </g>
    );
  },
  model: (ctx) => {
    let logged = "";
    const volts = () => KINDS[ctx.prop<string>("kind")]?.v ?? 9;
    const on = () => ctx.prop<boolean>("on") !== false;
    const check = () => {
      const p = ctx.sig("+");
      const n = ctx.sig("-");
      const shorted = p.conflict || n.conflict;
      if (shorted)
        ctx.problem("short", `Short circuit: the battery's + is tied to a different voltage (or straight to −). A real battery would get hot and drain in minutes.`, "error");
      else ctx.problem("short", null);
      const st = on() ? `${volts()} V` : "off";
      if (st !== logged) {
        logged = st;
        ctx.log(on() ? `Supplying ${volts().toFixed(1)} V` : "Switched off", "evt");
      }
    };
    return {
      start() {
        logged = "";
      },
      drive(pin: string) {
        if (pin === "+") return on() ? { v: volts(), strength: 3, kind: "supply", r: 0.5, src: KINDS[ctx.prop<string>("kind")]?.label ?? "battery" } : null;
        if (pin === "-") return { v: 0, strength: 3, kind: "supply", r: 0.1, src: "battery −" };
        return null;
      },
      onChange: check,
      onProp() {
        ctx.invalidate();
        check();
      },
    };
  },
};

// ================================================================ 2N2222 NPN
const npn: PartDef = {
  type: "npn-2n2222",
  name: "NPN Transistor 2N2222",
  category: "prototyping",
  description: "Small NPN switch (600 mA). A few mA into the base (through a ~1 kΩ resistor) lets a much larger current flow from C to E — use it as a low-side switch for motors, relays, buzzers and LED strips.",
  w: 20,
  h: 40,
  pad: { t: 4 },
  pins: [
    { id: "E", label: "E", x: 0, y: 40, kind: "passive", desc: "Emitter → GND (low-side switch)" },
    { id: "B", label: "B", x: 10, y: 40, kind: "passive", desc: "Base — drive through a 1 kΩ resistor" },
    { id: "C", label: "C", x: 20, y: 40, kind: "passive", desc: "Collector → load" },
  ],
  specs: { voltage: "VCE max 40 V", current: "IC max 600 mA", extra: [["VBE(on)", "≈0.65 V"], ["hFE", "100–300"]] },
  keywords: "transistor npn 2n2222 switch bjt",
  render: ({ vis }) => (
    <g>
      <line x1={0} y1={24} x2={0} y2={40} stroke="#b8bcc2" strokeWidth={1.3} />
      <line x1={10} y1={24} x2={10} y2={40} stroke="#b8bcc2" strokeWidth={1.3} />
      <line x1={20} y1={24} x2={20} y2={40} stroke="#b8bcc2" strokeWidth={1.3} />
      <path d="M-2 25 V10 A12 9 0 0 1 22 10 V25 Z" fill="#1d1d1d" stroke="#000" strokeWidth={0.5} />
      <rect x={-2} y={10} width={24} height={15} fill="#262626" />
      <Txt x={10} y={14} size={3.4} fill="#bbb">
        2N
      </Txt>
      <Txt x={10} y={19} size={3.4} fill="#bbb">
        2222
      </Txt>
      {vis.on && <circle cx={10} cy={4} r={1.8} fill="#00e676" />}
      <Txt x={0} y={33} size={3} fill="#333">
        E
      </Txt>
      <Txt x={10} y={33} size={3} fill="#333">
        B
      </Txt>
      <Txt x={20} y={33} size={3} fill="#333">
        C
      </Txt>
    </g>
  ),
  model: (ctx) => {
    let on = false;
    const log = throttle(ctx, 300);
    return {
      start() {
        on = false;
      },
      closed() {
        return on ? [["C", "E"]] : [];
      },
      onChange() {
        const b = ctx.sig("B");
        const e = ctx.sig("E");
        const vbe = live(b) && live(e) ? b.v - e.v : 0;
        const n = vbe > 0.65;
        if (n && b.kind === "gpio" && b.strength >= 2 && b.r < 150) {
          const ib = Math.round(((b.v - 0.7) / Math.max(b.r, 25)) * 1000);
          ctx.problem("rb", `Base driven straight from a GPIO pin with no resistor (~${ib} mA into the base). Add a 1 kΩ resistor between the pin and B.`, "warn");
        } else ctx.problem("rb", null);
        if (n && !live(e)) ctx.problem("e", "Emitter isn't connected — for a low-side switch tie E to GND.", "info");
        else ctx.problem("e", null);
        if (n !== on) {
          on = n;
          log("st", on ? `Saturated: C–E conducting (VBE ${vbe.toFixed(2)} V)` : "Cut-off: C–E open", "evt", true);
          ctx.vis({ on });
          ctx.invalidate();
        }
      },
    };
  },
};

// ============================================================ IRF520 MOSFET
const mosfet: PartDef = {
  type: "mosfet-irf520",
  name: "MOSFET Module (IRF520)",
  category: "power",
  description: "Low-side MOSFET switch board for 5–24 V loads (LED strips, pumps, motors). Load + goes to V+, load − to V−; SIG switches V− to ground. The IRF520 isn't logic-level: it needs ~5 V on SIG to turn fully on.",
  w: 100,
  h: 80,
  pins: [
    { id: "SIG", label: "SIG", x: 0, y: 20, kind: "in", desc: "Gate signal (needs ≈5 V for full turn-on)" },
    { id: "VCC", label: "VCC", x: 0, y: 30, kind: "nc", desc: "Not connected on most IRF520 modules" },
    { id: "GND", label: "GND", x: 0, y: 40, kind: "gnd", desc: "Signal ground" },
    { id: "V+", label: "V+", x: 100, y: 20, kind: "passive", desc: "Load + (same as VIN)" },
    { id: "V-", label: "V−", x: 100, y: 40, kind: "passive", desc: "Load − (switched to GND)" },
    { id: "VIN", label: "VIN", x: 40, y: 80, kind: "power", desc: "Load supply + (5–24 V)" },
    { id: "GNDP", label: "GND", x: 60, y: 80, kind: "gnd", desc: "Load supply −" },
  ],
  internal: [
    ["VIN", "V+"],
    ["GND", "GNDP"],
  ],
  specs: { voltage: "Load 0–24 V · gate 5–10 V", current: "≈5 A without heatsink", extra: [["Vgs(th)", "2–4 V (not logic-level)"]] },
  keywords: "mosfet irf520 switch driver module",
  render: ({ vis }) => (
    <g>
      <Pcb x={4} y={4} w={92} h={66} color="#5e2b97" r={3} />
      <Hole x={86} y={62} r={2.4} />
      <HeaderStrip x={3} y={15} w={7} h={30} />
      {[20, 30, 40].map((y, i) => (
        <g key={y}>
          <rect x={-1} y={y - 1.2} width={6} height={2.4} fill="url(#gold)" />
          <PinPad x={6.5} y={y} size={3.2} />
          <Txt x={13} y={y} size={3.6} anchor="start">
            {["SIG", "VCC", "GND"][i]}
          </Txt>
        </g>
      ))}
      <rect x={40} y={10} width={26} height={8} fill="url(#steel)" />
      <circle cx={53} cy={14} r={2.4} fill="#555" />
      <rect x={40} y={18} width={26} height={26} rx={1} fill="#1d1d1d" />
      <Txt x={53} y={28} size={3.6} fill="#ccc">
        IRF520
      </Txt>
      {[45, 53, 61].map((x) => (
        <rect key={x} x={x - 1} y={44} width={2} height={8} fill="#c8c8c8" />
      ))}
      <SmdLed x={28} y={56} on={vis.on ? 1 : 0} color="#ff1744" />
      <rect x={82} y={10} width={16} height={40} rx={1.5} fill="#1f6fd1" />
      {[20, 40].map((y) => (
        <circle key={y} cx={90} cy={y} r={5} fill="url(#steel)" stroke="#666" strokeWidth={0.4} />
      ))}
      <Txt x={78} y={20} size={3.4} anchor="end">
        V+
      </Txt>
      <Txt x={78} y={40} size={3.4} anchor="end">
        V−
      </Txt>
      <rect x={30} y={62} width={40} height={16} rx={1.5} fill="#1f6fd1" />
      {[40, 60].map((x) => (
        <circle key={x} cx={x} cy={70} r={5} fill="url(#steel)" stroke="#666" strokeWidth={0.4} />
      ))}
      <Txt x={50} y={58} size={3.2}>
        VIN · GND
      </Txt>
    </g>
  ),
  model: (ctx) => {
    let on = false;
    const log = throttle(ctx, 300);
    return {
      start() {
        on = false;
      },
      closed() {
        return on ? [["V-", "GNDP"]] : [];
      },
      onChange() {
        const s = ctx.sig("SIG");
        const g = ctx.sig("GND");
        const vgs = live(s) && live(g) ? s.v - g.v : live(s) ? s.v : 0;
        const n = vgs > 2.5;
        if (n && vgs < 4.2)
          ctx.problem("vgs", `Only ${vgs.toFixed(1)} V on SIG: the IRF520 needs ≈5–10 V to switch fully, so at 3.3 V it only half-conducts and gets hot. Use a logic-level MOSFET (IRLZ44N) or a 5 V signal.`, "warn");
        else ctx.problem("vgs", null);
        if (!live(g) && live(s)) ctx.problem("gnd", "Connect the module's GND to the microcontroller GND, otherwise SIG has no reference.", "warn");
        else ctx.problem("gnd", null);
        if (n !== on) {
          on = n;
          log("st", on ? `ON: V− switched to GND (Vgs ${vgs.toFixed(1)} V)` : "OFF: load disconnected", "evt", true);
          ctx.vis({ on });
          ctx.invalidate();
        }
      },
    };
  },
};

export const powerParts: PartDef[] = [battery, npn, mosfet];

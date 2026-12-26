import type { ModelCtx, PartDef, Signal } from "@/lib/types";
import { Txt } from "./svg";
import { clamp, throttle } from "./kit";

function across(a: Signal, b: Signal) {
  if (!Number.isFinite(a.v) || !Number.isFinite(b.v) || a.strength === 0 || b.strength === 0) return null;
  return a.v - b.v;
}

function Waves({ cx, cy, on, r = 26 }: { cx: number; cy: number; on: number; r?: number }) {
  if (on <= 0.02) return null;
  return (
    <g opacity={Math.min(1, 0.4 + on)} className="sound-waves">
      {[0, 1, 2].map((i) => (
        <path key={i} d={`M${cx + r + i * 6} ${cy - 8 - i * 3} Q${cx + r + 5 + i * 6} ${cy} ${cx + r + i * 6} ${cy + 8 + i * 3}`} stroke="#ff9800" strokeWidth={1.4} fill="none" style={{ animation: `pulse 0.6s ${i * 0.15}s infinite` }} />
      ))}
    </g>
  );
}

function BuzzerBody({ passive, on }: { passive: boolean; on: number }) {
  return (
    <g>
      <circle cx={10} cy={22} r={23} fill="#161616" stroke="#000" strokeWidth={0.6} />
      <circle cx={10} cy={22} r={21} fill="#1f1f1f" />
      <circle cx={10} cy={22} r={4} fill="#050505" />
      {!passive && (
        <>
          <rect x={-6} y={8} width={32} height={10} rx={1} fill="#f2f2f2" opacity={0.92} />
          <Txt x={10} y={13} size={2.6} fill="#333">REMOVE SEAL</Txt>
        </>
      )}
      <Txt x={-4} y={34} size={5} fill="#ddd">+</Txt>
      {passive && <circle cx={10} cy={22} r={14} fill="none" stroke="#2a2a2a" strokeWidth={0.6} />}
      <Waves cx={10} cy={22} on={on} />
    </g>
  );
}

const buzzerPins = [
  { id: "+", label: "+", x: 0, y: 50, kind: "passive" as const, desc: "Positive (longer leg)" },
  { id: "-", label: "−", x: 20, y: 50, kind: "passive" as const, desc: "Negative" },
];

function activeModel(ctx: ModelCtx) {
  let was = false;
  const log = throttle(ctx, 300);
  const upd = () => {
    const a = ctx.sig("+");
    const v = across(a, ctx.sig("-"));
    const f = Number(ctx.prop("freq")) || 2300;
    let on = 0;
    if (v !== null && v > 2.4) {
      on = clamp(v / 5, 0.35, 1.1);
      if (a.duty !== undefined && !a.freq) on *= a.duty;
      if (a.freq && a.duty !== undefined) on *= 0.7;
    }
    ctx.sound(on > 0.02 ? { freq: f, gain: 0.09 * on, timbre: "active" } : null);
    ctx.vis({ on });
    const s = on > 0.02;
    if (s !== was) {
      was = s;
      log("s", s ? `BEEP · internal oscillator ~${f} Hz · ${v?.toFixed(1)} V` : "silent", "evt", true);
    }
  };
  return { onChange: upd, onProp: upd, dispose: () => ctx.sound(null), start: () => (was = false) };
}

function toneModel(ctx: ModelCtx, kind: "piezo" | "speaker") {
  let was = 0;
  let lastLvl = 0;
  const log = throttle(ctx, 250);
  const upd = () => {
    const a = ctx.sig("+");
    const b = ctx.sig("-");
    const v = across(a, b);
    let freq = 0;
    let on = 0;
    if (v !== null) {
      const f = a.freq ?? b.freq;
      const amp = Math.abs(a.duty !== undefined || a.freq ? ctx.v("+") : v);
      if (f && f > 15) {
        freq = f;
        const duty = a.duty ?? 0.5;
        on = clamp((amp / 5) * (1 - Math.abs(duty - 0.5)) * 1.6, 0.15, 1);
        if (kind === "speaker") {
          const r = (Number.isFinite(a.r) ? a.r : 0) + (Number.isFinite(b.r) ? b.r : 0);
          const i = amp / (r + 8);
          on = clamp(i / 0.05, 0.08, 1);
          if (a.kind === "gpio" && i > 0.04 && r < 60)
            ctx.problem("gpio", `An 8 Ω speaker on a GPIO pin draws ~${Math.round(i * 1000)} mA (pin max 40 mA). Add a ≥100 Ω resistor or drive it with a transistor/amplifier.`, "warn");
          else ctx.problem("gpio", null);
        }
      } else {
        const lvl = v > 1.5 ? 1 : 0;
        if (lvl !== lastLvl && ctx.running()) ctx.click(kind === "speaker" ? "pop" : "tick", 0.5);
        lastLvl = lvl;
      }
    }
    ctx.sound(freq ? { freq, gain: (kind === "speaker" ? 0.16 : 0.08) * on, timbre: kind } : null);
    ctx.vis({ on: freq ? on : 0, freq });
    if (Math.round(freq) !== Math.round(was)) {
      log("f", freq ? `tone ${Math.round(freq)} Hz` : "silent", "evt", true);
      was = freq;
    }
  };
  return { onChange: upd, dispose: () => ctx.sound(null), start: () => (was = 0) };
}

export const sound: PartDef[] = [
  {
    type: "buzzer-active",
    name: "Active Buzzer",
    category: "sound",
    description: "Has a built-in oscillator: apply DC (HIGH) and it beeps at a fixed pitch (~2.3 kHz). Can't play melodies.",
    w: 20,
    h: 50,
    pad: { l: 14, r: 14, t: 2 },
    pins: buzzerPins,
    props: [{ key: "freq", label: "Resonant frequency", type: "number", group: "config", default: 2300, min: 1500, max: 4000, step: 100, unit: "Hz" }],
    specs: { voltage: "3.5–5.5 V (works weaker at 3.3 V)", current: "≈30 mA", extra: [["Sound", "≥85 dB @10 cm"]] },
    keywords: "buzzer beeper alarm active piezo",
    render: ({ vis }) => (
      <g>
        <line x1={0} y1={40} x2={0} y2={50} stroke="#b8bcc2" strokeWidth={1.4} />
        <line x1={20} y1={40} x2={20} y2={50} stroke="#b8bcc2" strokeWidth={1.4} />
        <BuzzerBody passive={false} on={vis.on ?? 0} />
      </g>
    ),
    model: activeModel,
  },
  {
    type: "buzzer-passive",
    name: "Passive Buzzer",
    category: "sound",
    description: "A bare piezo transducer — needs a square wave (tone(pin, freq)) to make sound, so it can play melodies. A steady HIGH only clicks.",
    w: 20,
    h: 50,
    pad: { l: 14, r: 14, t: 2 },
    pins: buzzerPins,
    specs: { voltage: "3–5 V square wave", current: "≈20 mA", extra: [["Range", "≈100 Hz – 10 kHz"]] },
    keywords: "buzzer piezo passive tone melody",
    render: ({ vis }) => (
      <g>
        <line x1={0} y1={40} x2={0} y2={50} stroke="#b8bcc2" strokeWidth={1.4} />
        <line x1={20} y1={40} x2={20} y2={50} stroke="#b8bcc2" strokeWidth={1.4} />
        <rect x={-8} y={40} width={36} height={4} fill="#1b5e20" />
        <BuzzerBody passive on={vis.on ?? 0} />
        {vis.freq ? (
          <Txt x={10} y={-6} size={4.5} fill="#e65100" weight={700}>
            {Math.round(vis.freq)} Hz
          </Txt>
        ) : null}
      </g>
    ),
    model: (ctx) => toneModel(ctx, "piezo"),
  },
  {
    type: "speaker-8ohm",
    name: "Speaker (8 Ω)",
    category: "sound",
    description: "0.5 W 8 Ω speaker. Driven with tone() it plays a fuller sound than a piezo. Draws a lot of current — use a series resistor or an amplifier.",
    w: 60,
    h: 70,
    pins: [
      { id: "+", label: "+", x: 20, y: 70, kind: "passive" },
      { id: "-", label: "−", x: 40, y: 70, kind: "passive" },
    ],
    specs: { voltage: "≤ 2 V RMS", current: "≈ 250 mA @0.5 W", extra: [["Impedance", "8 Ω"]] },
    keywords: "speaker loudspeaker audio sound 8 ohm",
    render: ({ vis }) => {
      const on = vis.on ?? 0;
      return (
        <g>
          <circle cx={30} cy={28} r={28} fill="#2a2a2a" stroke="#111" strokeWidth={0.8} />
          <circle cx={30} cy={28} r={24} fill="#3b3b3b" />
          <circle cx={30} cy={28} r={20} fill="url(#steel)" opacity={0.25} />
          <g style={on > 0.02 ? { animation: "speakerPulse 0.08s infinite" } : undefined}>
            <circle cx={30} cy={28} r={18} fill="#4a4a4a" />
            <circle cx={30} cy={28} r={7} fill="#1d1d1d" />
          </g>
          {[0, 90, 180, 270].map((a) => (
            <circle key={a} cx={30 + 25 * Math.cos((a * Math.PI) / 180 + 0.78)} cy={28 + 25 * Math.sin((a * Math.PI) / 180 + 0.78)} r={1.6} fill="#888" />
          ))}
          <line x1={20} y1={54} x2={20} y2={70} stroke="#e53935" strokeWidth={1.6} />
          <line x1={40} y1={54} x2={40} y2={70} stroke="#212121" strokeWidth={1.6} />
          <Waves cx={30} cy={28} on={on} r={32} />
          {vis.freq ? (
            <Txt x={30} y={-6} size={4.5} fill="#e65100" weight={700}>
              {Math.round(vis.freq)} Hz
            </Txt>
          ) : null}
        </g>
      );
    },
    model: (ctx) => toneModel(ctx, "speaker"),
  },
];

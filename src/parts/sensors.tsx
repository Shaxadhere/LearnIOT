import type { PointerEvent as RPointerEvent, ReactNode } from "react";
import type { DeviceModel, Drive, ModelCtx, PartDef, PinDef, RenderProps } from "@/lib/types";
import { audio } from "@/lib/audio";
import { BottomHeader, Chip, Hole, Pcb, Smd, SmdLed, Txt, bottomPins } from "./svg";
import { clamp, drift, gauss, high, power, throttle } from "./kit";
import { vehicleMotion } from "./vehicle";

// =================================================================== helpers
const sensorOut = (v: number, r = 1000, src?: string): Drive => ({ v, strength: 2, r, kind: "sensor", src });
const hex2 = (n: number) => (n & 255).toString(16).toUpperCase().padStart(2, "0");
const isLowVoltBoard = (type: string) => /esp32|esp8266|pico/.test(type);

type SetProp = RenderProps["setProp"];

/** press-and-hold control (momentary prop) */
function Hold({ k, on, setProp, children }: { k: string; on: boolean; setProp: SetProp; children: ReactNode }) {
  return (
    <g
      data-control="1"
      style={{ cursor: "pointer" }}
      onPointerDown={(e: RPointerEvent) => {
        e.stopPropagation();
        setProp(k, true);
      }}
      onPointerUp={(e: RPointerEvent) => {
        e.stopPropagation();
        if (on) setProp(k, false);
      }}
      onPointerLeave={() => {
        if (on) setProp(k, false);
      }}
    >
      {children}
    </g>
  );
}

/** click-to-toggle control (boolean prop) */
function Toggle({ k, on, setProp, children }: { k: string; on: boolean; setProp: SetProp; children: ReactNode }) {
  return (
    <g
      data-control="1"
      style={{ cursor: "pointer" }}
      onPointerDown={(e: RPointerEvent) => {
        e.stopPropagation();
        setProp(k, !on);
      }}
    >
      {children}
    </g>
  );
}

/** Blue trim potentiometer as found on LM393 modules */
function TrimPot({ x, y }: { x: number; y: number }) {
  return (
    <g>
      <rect x={x - 6} y={y - 6} width={12} height={12} rx={1} fill="#1e5bd6" stroke="#0b2f7a" strokeWidth={0.5} />
      <circle cx={x} cy={y} r={3.6} fill="url(#gold)" />
      <path d={`M${x - 2.4} ${y} H${x + 2.4} M${x} ${y - 2.4} V${y + 2.4}`} stroke="#7a5a10" strokeWidth={0.8} />
    </g>
  );
}

function ModuleBase({ w, h, color, holes = true, children }: { w: number; h: number; color: string; holes?: boolean; children?: ReactNode }) {
  return (
    <g>
      <Pcb w={w} h={h - 8} color={color} r={2.5} />
      {holes && w >= 40 && (
        <>
          <Hole x={7} y={7} r={2.2} />
          <Hole x={w - 7} y={7} r={2.2} />
        </>
      )}
      {children}
    </g>
  );
}

function pinsWithDesc(pins: PinDef[], desc: Record<string, string>) {
  for (const p of pins) if (desc[p.id]) p.desc = desc[p.id];
  return pins;
}

// ===================================================================== PIR
const pirPins = pinsWithDesc(bottomPins(["VCC", "OUT", "GND"], 40, 110), {
  VCC: "Supply 4.5–20 V (on-board 3.3 V regulator)",
  OUT: "Digital out: 3.3 V HIGH while motion is detected",
  GND: "Ground",
});

const pir: PartDef = {
  type: "pir-hcsr501",
  name: "PIR Motion Sensor (HC-SR501)",
  category: "sensors",
  description: "Passive-infrared motion detector. OUT goes HIGH (3.3 V) when a warm body moves in front of the Fresnel lens, then stays HIGH for the hold time. Needs 4.5–20 V and a warm-up period after power-on.",
  w: 100,
  h: 110,
  pins: pirPins,
  props: [
    { key: "motion", label: "Wave hand in front", type: "momentary", group: "env", default: false },
    { key: "auto", label: "People walk by randomly", type: "boolean", group: "env", default: false },
    { key: "hold", label: "Hold time (time-delay pot)", type: "slider", group: "config", default: 3, min: 1, max: 60, step: 1, unit: "s", hint: "Real pot range ≈ 3 s – 5 min" },
    {
      key: "retrigger",
      label: "Trigger mode (jumper)",
      type: "select",
      group: "config",
      default: "H",
      options: [
        { value: "H", label: "H — repeatable (stays HIGH while motion continues)" },
        { value: "L", label: "L — single (goes LOW after hold time)" },
      ],
    },
    { key: "warmup", label: "Warm-up after power-on", type: "slider", group: "config", default: 4, min: 0, max: 60, step: 1, unit: "s", hint: "A real HC-SR501 needs ≈ 30–60 s" },
  ],
  specs: { voltage: "4.5–20 V", current: "≈ 65 µA", iface: "Digital (3.3 V HIGH)", extra: [["Range", "≈ 3–7 m, 110° cone"], ["Lockout", "≈ 2.5 s after OUT falls"]] },
  keywords: "pir motion hc-sr501 infrared presence",
  render: ({ part, vis, setProp }) => {
    const on = !!vis.on;
    const out = !!vis.out;
    const motion = !!part.props.motion;
    return (
      <g>
        <ModuleBase w={100} h={110} color="#1f7a3a">
          <Hole x={7} y={95} r={2.2} />
          <Hole x={93} y={95} r={2.2} />
          <circle cx={14} cy={92} r={5} fill="#f28c28" stroke="#8a4a10" strokeWidth={0.6} />
          <circle cx={86} cy={92} r={5} fill="#f28c28" stroke="#8a4a10" strokeWidth={0.6} />
          <Txt x={14} y={84} size={3}>SENS</Txt>
          <Txt x={86} y={84} size={3}>TIME</Txt>
        </ModuleBase>
        {out && (
          <g opacity={0.7}>
            {[44, 52, 60].map((r, i) => (
              <path key={r} d={`M${50 - r * 0.7} ${48 - r * 0.7} A${r} ${r} 0 0 1 ${50 + r * 0.7} ${48 - r * 0.7}`} stroke="#ff5252" strokeWidth={1.4} fill="none" opacity={0.8 - i * 0.22} />
            ))}
          </g>
        )}
        <Hold k="motion" on={motion} setProp={setProp}>
          <circle cx={50} cy={46} r={40} fill="url(#domeWhite)" stroke="#c8c6bd" strokeWidth={0.8} />
          {[10, 18, 26, 34].map((r) => (
            <circle key={r} cx={50} cy={46} r={r} fill="none" stroke="#d6d4ca" strokeWidth={0.8} />
          ))}
          {Array.from({ length: 12 }, (_, i) => {
            const a = (i / 12) * Math.PI * 2;
            return <line key={i} x1={50 + Math.cos(a) * 10} y1={46 + Math.sin(a) * 10} x2={50 + Math.cos(a) * 40} y2={46 + Math.sin(a) * 40} stroke="#d9d7ce" strokeWidth={0.6} />;
          })}
          <circle cx={36} cy={30} r={10} fill="url(#shine)" />
          {motion && <Txt x={50} y={46} size={14}>✋</Txt>}
        </Hold>
        {on && vis.warm && (
          <Txt x={50} y={98} size={4} fill="#ffeb3b">
            warming up…
          </Txt>
        )}
        {on && !vis.warm && (
          <Txt x={50} y={98} size={4.4} fill={out ? "#ff8a80" : "#c8e6c9"}>
            OUT {out ? "HIGH" : "LOW"}
          </Txt>
        )}
        <BottomHeader pins={pirPins} h={110} />
      </g>
    );
  },
  model: (ctx) => {
    let pw = { ok: false, v: 0, low: false };
    let out = false;
    let upAt = 0;
    let holdUntil = 0;
    let lockUntil = 0;
    let autoUntil = -1;
    let autoNext = 0;
    let falseUntil = 0;
    let lastVis = "";
    const pushVis = (warm: boolean, det: boolean) => {
      const k = `${pw.ok}|${out}|${warm}|${det}`;
      if (k === lastVis) return;
      lastVis = k;
      ctx.vis({ on: pw.ok, out, warm, det });
    };
    const setOut = (v: boolean, why: string) => {
      if (v === out) return;
      out = v;
      ctx.log(v ? `OUT → HIGH (3.3 V) · ${why}` : `OUT → LOW · ${why}`, "evt");
      ctx.invalidate();
    };
    return {
      start() {
        out = false;
        upAt = ctx.now();
        holdUntil = 0;
        lockUntil = 0;
        autoUntil = -1;
        autoNext = ctx.now() + 3000 + Math.random() * 5000;
        lastVis = "";
      },
      drive(pin) {
        if (pin !== "OUT" || !pw.ok) return null;
        return sensorOut(out ? 3.3 : 0, 220, "PIR OUT");
      },
      onChange() {
        const was = pw.ok;
        pw = power(ctx, [4.5, 20]);
        if (pw.low) ctx.problem("power", `HC-SR501 needs at least 4.5 V on VCC (got ${pw.v.toFixed(1)} V). Power it from 5V/VIN — at 3.3 V it false-triggers or never triggers.`, "warn");
        if (pw.ok && !was) {
          upAt = ctx.now();
          if (ctx.running()) ctx.log(`Powered (${pw.v.toFixed(1)} V) — warming up for ${ctx.prop<number>("warmup")} s`, "evt");
        }
        if (!pw.ok && out) {
          out = false;
          ctx.invalidate();
        }
        pushVis(pw.ok && ctx.now() - upAt < Number(ctx.prop("warmup")) * 1000, false);
      },
      tick() {
        if (!pw.ok) return;
        const now = ctx.now();
        const warm = now - upAt < Number(ctx.prop("warmup")) * 1000;
        // random visitors
        if (ctx.prop<boolean>("auto")) {
          if (now > autoNext && autoUntil < now) {
            autoUntil = now + 1200 + Math.random() * 2800;
            autoNext = autoUntil + 5000 + Math.random() * 10000;
          }
        }
        const det = !!ctx.prop<boolean>("motion") || (ctx.prop<boolean>("auto") && now < autoUntil);
        if (warm) {
          // the pyroelectric element settles: random false triggers
          if (!out && Math.random() < 0.002) {
            falseUntil = now + 600 + Math.random() * 1200;
            setOut(true, "false trigger during warm-up");
          }
          if (out && now > falseUntil) setOut(false, "warm-up noise");
          pushVis(true, det);
          return;
        }
        if (out && falseUntil && now > falseUntil && holdUntil === 0) {
          falseUntil = 0;
          setOut(false, "warm-up noise");
          lockUntil = now + 2500;
        }
        const mode = ctx.prop<string>("retrigger");
        const hold = Number(ctx.prop("hold")) * 1000;
        if (det) {
          if (!out && now >= lockUntil) {
            holdUntil = now + hold;
            setOut(true, "motion detected");
          } else if (out && mode === "H") holdUntil = now + hold;
        }
        if (out && holdUntil && now >= holdUntil) {
          holdUntil = 0;
          lockUntil = now + 2500;
          setOut(false, `hold time elapsed · ${mode === "H" ? "no motion" : "single-trigger mode"} · 2.5 s lockout`);
        }
        pushVis(false, det);
      },
    };
  },
};

// ================================================================== HC-SR04
const srPins = pinsWithDesc(bottomPins(["VCC", "TRIG", "ECHO", "GND"], 60, 80), {
  VCC: "5 V supply (unreliable at 3.3 V)",
  TRIG: "Trigger input: 10 µs HIGH pulse starts a measurement",
  ECHO: "Echo output: HIGH pulse width = round-trip time (5 V level!)",
  GND: "Ground",
});

const hcsr04: PartDef = {
  type: "hcsr04",
  name: "Ultrasonic Distance (HC-SR04)",
  category: "sensors",
  description: "Sends a 40 kHz ultrasonic burst when TRIG gets a 10 µs pulse, then holds ECHO HIGH for the echo's round-trip time. distance (cm) = duration (µs) × 0.0343 / 2. Range 2–400 cm.",
  w: 150,
  h: 80,
  pins: srPins,
  props: [{ key: "distance", label: "Obstacle distance", type: "slider", group: "env", default: 25, min: 1, max: 450, step: 0.5, unit: "cm", hint: "> 400 cm = nothing in range" }],
  specs: { voltage: "5 V (4.5–5.5 V)", current: "15 mA", iface: "TRIG / ECHO pulse", extra: [["Range", "2–400 cm, ±3 mm"], ["Beam", "≈ 15°"], ["Echo timeout", "≈ 38 ms (no obstacle)"]] },
  keywords: "ultrasonic distance sonar hc-sr04 range",
  render: ({ part, vis }) => {
    const d = Number(part.props.distance ?? 25);
    const ping = !!vis.ping;
    const Trans = ({ x, label }: { x: number; label: string }) => (
      <g>
        <circle cx={x} cy={32} r={26} fill="url(#steel)" stroke="#777" strokeWidth={0.6} />
        <circle cx={x} cy={32} r={20} fill="#2a2a2a" />
        <circle cx={x} cy={32} r={19} fill="none" stroke="#555" strokeWidth={0.5} strokeDasharray="1 1.2" />
        {Array.from({ length: 6 }, (_, i) => (
          <line key={i} x1={x - 18} y1={32 - 15 + i * 6} x2={x + 18} y2={32 - 15 + i * 6} stroke="#3a3a3a" strokeWidth={1.6} />
        ))}
        <Txt x={x} y={63} size={5} fill="#fff">
          {label}
        </Txt>
      </g>
    );
    return (
      <g>
        <ModuleBase w={150} h={80} color="#1f5fa8" />
        {ping &&
          [0, 1, 2].map((i) => (
            <path key={i} d={`M${48 - i * 4} ${-4 - i * 7} Q75 ${-16 - i * 9} ${102 + i * 4} ${-4 - i * 7}`} stroke="#80d8ff" strokeWidth={1.4} fill="none" opacity={0.9 - i * 0.25} />
          ))}
        <Trans x={38} label="T" />
        <Trans x={112} label="R" />
        <rect x={66} y={8} width={18} height={8} rx={4} fill="url(#steelH)" stroke="#888" strokeWidth={0.4} />
        <Txt x={75} y={24} size={5} weight={700}>
          HC-SR04
        </Txt>
        <rect x={56} y={-14} width={38} height={9} rx={2} fill="rgba(0,0,0,0.55)" />
        <Txt x={75} y={-9.5} size={4.4} fill={d > 400 ? "#ffab91" : "#e1f5fe"}>
          {d > 400 ? "nothing in range" : `↕ ${d.toFixed(1)} cm`}
        </Txt>
        <BottomHeader pins={srPins} h={80} />
      </g>
    );
  },
  model: (ctx) => {
    let pw = { ok: false, v: 0, low: false };
    let trigHigh = false;
    let trigRise = 0;
    let lastTrig = -1e9;
    let pingUntil = 0;
    const log = throttle(ctx, 350);
    const noise = drift(0.12, 0.01);
    return {
      start() {
        trigHigh = false;
        lastTrig = -1e9;
        pingUntil = 0;
      },
      drive(pin) {
        if (pin !== "ECHO" || !pw.ok) return null;
        return sensorOut(0, 100, "ECHO");
      },
      onChange() {
        pw = power(ctx, [4.5, 5.5]);
        if (pw.low) ctx.problem("power", `HC-SR04 is specified for 5 V; at ${pw.v.toFixed(1)} V many units miss echoes or return 0. Power it from 5V/VIN.`, "warn");
        if (pw.ok && pw.v > 4.2) {
          const bad = ctx.peers("ECHO").find((p) => isLowVoltBoard(p.type));
          ctx.problem("echo5v", bad ? `ECHO outputs 5 V pulses straight into a 3.3 V board pin. Use a voltage divider (e.g. 1 kΩ + 2 kΩ) on ECHO.` : null, "warn");
        } else ctx.problem("echo5v", null);
        const t = pw.ok && high(ctx, "TRIG", 5, 0.4);
        if (t && !trigHigh) {
          trigHigh = true;
          trigRise = ctx.now();
        } else if (!t && trigHigh) {
          trigHigh = false;
          lastTrig = ctx.now();
          pingUntil = ctx.now() + 160;
          ctx.vis({ ping: true });
        }
      },
      tick() {
        if (pingUntil && ctx.now() > pingUntil) {
          pingUntil = 0;
          ctx.vis({ ping: false });
        }
      },
      pulseIn(pin: string, level: number) {
        if (pin !== "ECHO" || level !== 1) return -1;
        if (!pw.ok) return -1;
        const now = ctx.now();
        if (now - lastTrig > 80) {
          log("notrig", "pulseIn(ECHO) but no TRIG pulse was received — send LOW 2 µs, HIGH 10 µs, LOW first", "warn");
          return -1;
        }
        lastTrig = -1e9;
        if (pw.low && Math.random() < 0.45) {
          log("lowv", `TRIG received but no echo (sensor under-powered at ${pw.v.toFixed(1)} V)`, "err");
          return -1;
        }
        let d = Number(ctx.prop("distance")) + noise();
        let us: number;
        if (d > 400) {
          us = 38000 + Math.random() * 400;
          log("echo", `TRIG ↑ (${Math.max(10, Math.round((now - trigRise) * 1000))} µs) → 8×40 kHz burst → no echo · ECHO held ${(us / 1000).toFixed(1)} ms (timeout)`);
          return us;
        }
        if (d < 2) d = 2 + Math.random() * 1.5;
        us = (d * 2) / 0.0343;
        log("echo", `TRIG ↑ → 8×40 kHz burst → ECHO ${Math.round(us)} µs (${d.toFixed(1)} cm)`);
        return us;
      },
    };
  },
};

// ===================================================================== DHT
function dhtDef(kind: 11 | 22): PartDef {
  const h = kind === 22 ? 100 : 90;
  const pins = pinsWithDesc(bottomPins(["VCC", "DATA", "NC", "GND"], 10, h), {
    VCC: "3.3–6 V",
    DATA: "Single-wire bidirectional data (needs a 10 kΩ pull-up; the library enables the internal one)",
    NC: "Not connected",
    GND: "Ground",
  });
  pins.find((p) => p.id === "NC")!.kind = "nc";
  const body = kind === 22 ? "#f2f1ec" : "#2f7fd6";
  const slot = kind === 22 ? "#cfcdc4" : "#1c5ca6";
  return {
    type: `dht${kind}`,
    name: kind === 22 ? "DHT22 / AM2302 Temp & Humidity" : "DHT11 Temp & Humidity",
    category: "sensors",
    description:
      kind === 22
        ? "Digital temperature (−40–80 °C, ±0.5 °C) and humidity (0–100 %, ±2–5 %) sensor with a single-wire protocol. Read at most every 2 s."
        : "Basic digital temperature (0–50 °C, ±2 °C) and humidity (20–90 %, ±5 %) sensor. 1 °C / 1 % resolution, read at most every 1–2 s.",
    w: 50,
    h,
    pins,
    props: [
      { key: "temp", label: "Air temperature", type: "slider", group: "env", default: 24, min: kind === 22 ? -40 : -10, max: kind === 22 ? 80 : 60, step: 0.1, unit: "°C" },
      { key: "humidity", label: "Relative humidity", type: "slider", group: "env", default: 55, min: 0, max: 100, step: 0.5, unit: "%" },
    ],
    specs:
      kind === 22
        ? { voltage: "3.3–6 V", current: "1–1.5 mA measuring", iface: "Single-wire (40-bit frame)", extra: [["Sampling", "0.5 Hz (2 s)"], ["Accuracy", "±0.5 °C, ±2 % RH"]] }
        : { voltage: "3.3–5.5 V", current: "0.3 mA", iface: "Single-wire (40-bit frame)", extra: [["Sampling", "1 Hz"], ["Accuracy", "±2 °C, ±5 % RH"]] },
    keywords: `dht${kind} temperature humidity weather`,
    render: ({ vis }) => {
      const bh = h - 26;
      return (
        <g>
          {[10, 20, 30, 40].map((x) => (
            <rect key={x} x={x - 1.2} y={bh - 2} width={2.4} height={h - bh + 2} fill="url(#goldV)" />
          ))}
          <rect x={4} y={0} width={42} height={bh} rx={2.5} fill={body} stroke="rgba(0,0,0,0.25)" strokeWidth={0.6} />
          {Array.from({ length: kind === 22 ? 6 : 5 }, (_, r) =>
            Array.from({ length: 4 }, (_, c) => <rect key={`${r}${c}`} x={10 + c * 8.5} y={6 + r * 7} width={5.5} height={4.5} rx={0.8} fill={slot} />),
          )}
          <Txt x={25} y={bh - 10} size={5} weight={700} fill={kind === 22 ? "#555" : "#e3f2fd"}>
            {kind === 22 ? "AM2302" : "DHT11"}
          </Txt>
          {vis.rd && <circle cx={42} cy={bh - 6} r={1.6} fill="#4caf50" />}
        </g>
      );
    },
    model: (ctx) => {
      let pw = { ok: false, v: 0, low: false };
      const nt = drift(kind === 22 ? 0.25 : 0.8, 0.01);
      const nh = drift(kind === 22 ? 1.2 : 3, 0.01);
      let last = -1e9;
      let rdUntil = 0;
      return {
        start() {
          last = -1e9;
          rdUntil = 0;
        },
        onChange() {
          pw = power(ctx, kind === 22 ? [3.3, 6] : [3.3, 5.5]);
          ctx.vis({ on: pw.ok });
        },
        tick() {
          if (rdUntil && ctx.now() > rdUntil) {
            rdUntil = 0;
            ctx.vis({ rd: false });
          }
        },
        dhtRead() {
          if (!pw.ok) {
            ctx.log("Start signal sent, but no 80 µs response — sensor not powered", "err");
            return { ok: false, bytes: [0, 0, 0, 0, 0] };
          }
          const now = ctx.now();
          if (pw.low && Math.random() < 0.3) {
            ctx.log("Response timeout (under-voltage) → read failed", "err");
            return { ok: false, bytes: [0, 0, 0, 0, 0] };
          }
          if (now - last < (kind === 22 ? 1800 : 900)) ctx.log(`Polled after only ${Math.round(now - last)} ms — the ${kind === 22 ? "DHT22 needs 2 s" : "DHT11 needs 1 s"} between reads (returns the previous reading)`, "warn");
          last = now;
          let t = Number(ctx.prop("temp")) + nt();
          let hRh = Number(ctx.prop("humidity")) + nh();
          let bytes: number[];
          if (kind === 22) {
            t = clamp(t, -40, 80);
            hRh = clamp(hRh, 0, 99.9);
            const rh = Math.round(hRh * 10);
            const tt = Math.round(Math.abs(t) * 10);
            bytes = [(rh >> 8) & 255, rh & 255, ((tt >> 8) & 127) | (t < 0 ? 0x80 : 0), tt & 255];
          } else {
            t = clamp(t, 0, 50);
            hRh = clamp(hRh, 20, 90);
            const ti = Math.floor(t);
            bytes = [Math.round(hRh), 0, ti, Math.round((t - ti) * 10) % 10];
          }
          bytes.push((bytes[0] + bytes[1] + bytes[2] + bytes[3]) & 255);
          const dec =
            kind === 22
              ? `RH ${(((bytes[0] << 8) | bytes[1]) / 10).toFixed(1)} % · T ${((bytes[2] & 0x80 ? -1 : 1) * (((bytes[2] & 0x7f) << 8) | bytes[3]) / 10).toFixed(1)} °C`
              : `RH ${bytes[0]} % · T ${bytes[2]}.${bytes[3]} °C`;
          ctx.log(`◀ 40-bit frame ${bytes.map(hex2).join(" ")} → ${dec} · checksum ✓`, "tx");
          ctx.vis({ rd: true });
          rdUntil = now + 200;
          return { ok: true, bytes };
        },
      } as DeviceModel;
    },
  };
}

// =================================================================== DS18B20
function crc8(bytes: number[]) {
  let crc = 0;
  for (let b of bytes) {
    for (let i = 0; i < 8; i++) {
      const mix = (crc ^ b) & 1;
      crc >>= 1;
      if (mix) crc ^= 0x8c;
      b >>= 1;
    }
  }
  return crc;
}

const dsPins: PinDef[] = [
  { id: "VCC", label: "VCC", x: 20, y: 110, kind: "power", desc: "Red wire · 3.0–5.5 V" },
  { id: "DQ", label: "DQ", x: 30, y: 110, kind: "io", desc: "Yellow wire · 1-Wire data (needs 4.7 kΩ pull-up to VCC)" },
  { id: "GND", label: "GND", x: 40, y: 110, kind: "gnd", desc: "Black wire · ground" },
];

const ds18b20: PartDef = {
  type: "ds18b20",
  name: "DS18B20 Waterproof Temp Probe",
  category: "sensors",
  description: "Digital 1-Wire thermometer in a steel probe (−55–125 °C, ±0.5 °C). Needs a 4.7 kΩ pull-up resistor between DQ (yellow) and VCC (red). Conversion takes 750 ms at 12-bit.",
  w: 60,
  h: 110,
  pins: dsPins,
  props: [
    { key: "temp", label: "Probe temperature", type: "slider", group: "env", default: 22, min: -55, max: 125, step: 0.1, unit: "°C" },
    {
      key: "pullup",
      label: "Pull-up resistor",
      type: "select",
      group: "config",
      default: "none",
      options: [
        { value: "none", label: "Bare probe — add a 4.7 kΩ resistor DQ→VCC" },
        { value: "module", label: "Adapter board with built-in 4.7 kΩ" },
      ],
    },
  ],
  specs: { voltage: "3.0–5.5 V", current: "1.5 mA converting", iface: "1-Wire (Dallas)", extra: [["Resolution", "9–12 bit (0.5–0.0625 °C)"], ["Conversion", "94–750 ms"]] },
  keywords: "ds18b20 temperature onewire 1-wire dallas probe waterproof",
  render: ({ part, vis }) => {
    const t = Number(part.props.temp ?? 22);
    const hot = clamp((t - 30) / 80, 0, 1);
    const cold = clamp((10 - t) / 60, 0, 1);
    return (
      <g>
        {hot > 0 && <circle cx={30} cy={18} r={14 + 10 * hot} fill="#ff7043" opacity={0.35 * hot} filter="url(#glowBig)" />}
        {cold > 0 && <circle cx={30} cy={18} r={14 + 8 * cold} fill="#4fc3f7" opacity={0.35 * cold} filter="url(#glowBig)" />}
        <rect x={23} y={0} width={14} height={40} rx={7} fill="url(#steelH)" stroke="#888" strokeWidth={0.5} />
        <rect x={23} y={34} width={14} height={4} fill="#999" />
        <path d="M30 40 C30 52 30 56 30 62" stroke="#1c1c1c" strokeWidth={6} fill="none" strokeLinecap="round" />
        <path d="M30 62 C22 72 20 80 20 96" stroke="#d32f2f" strokeWidth={2.2} fill="none" />
        <path d="M30 62 C30 74 30 84 30 96" stroke="#fbc02d" strokeWidth={2.2} fill="none" />
        <path d="M30 62 C38 72 40 80 40 96" stroke="#222" strokeWidth={2.2} fill="none" />
        {[20, 30, 40].map((x) => (
          <rect key={x} x={x - 1.3} y={96} width={2.6} height={14} fill="url(#goldV)" />
        ))}
        <rect x={8} y={8} width={14} height={8} rx={1.5} fill="rgba(0,0,0,0.55)" />
        <Txt x={15} y={12} size={3.6} fill="#fff">
          {t.toFixed(0)}°
        </Txt>
        {vis.on && <circle cx={37} cy={58} r={1.5} fill="#4caf50" />}
      </g>
    );
  },
  model: (ctx) => {
    let pw = { ok: false, v: 0, low: false };
    let converted = false;
    let value = 85;
    let res = 12;
    const n = drift(0.06, 0.01);
    const pullupOk = () => {
      if (ctx.prop<string>("pullup") === "module") return true;
      const s = ctx.sig("DQ");
      return s.strength === 1 && s.v > 2.5;
    };
    const check = () => {
      if (!pw.ok) return false;
      if (!pullupOk()) {
        ctx.problem("pullup", "DS18B20 data line has no pull-up: connect a 4.7 kΩ resistor between DQ (yellow) and VCC (red). Without it the bus can't idle HIGH and reads return −127 °C.", "warn");
        return false;
      }
      ctx.problem("pullup", null);
      return true;
    };
    return {
      start() {
        converted = false;
        value = 85;
      },
      onChange() {
        pw = power(ctx, [3.0, 5.5]);
        if (!pw.ok) converted = false;
        ctx.vis({ on: pw.ok });
        if (!ctx.running() && pw.ok) {
          // design-time check only flags missing pull-up if the line isn't driven at all
          const s = ctx.sig("DQ");
          if (ctx.prop<string>("pullup") !== "module" && s.strength === 0)
            ctx.problem("pullup", "DS18B20 DQ needs a 4.7 kΩ pull-up resistor to VCC (bare probe).", "info");
          else ctx.problem("pullup", null);
        }
      },
      dsConvert(bits: number) {
        res = clamp(Math.round(bits || 12), 9, 12);
        if (!pw.ok) {
          ctx.log("Reset pulse → no presence pulse (probe not powered)", "err");
          return;
        }
        if (!check()) {
          ctx.log("Reset pulse → bus stuck LOW / no presence (missing pull-up)", "err");
          return;
        }
        const step = [0.5, 0.25, 0.125, 0.0625][res - 9];
        const t = clamp(Number(ctx.prop("temp")) + n(), -55, 125);
        value = Math.round(t / step) * step;
        converted = true;
        ctx.log(`Reset → presence ✓ · Skip ROM 0xCC · Convert T 0x44 (${res}-bit, ${[94, 188, 375, 750][res - 9]} ms)`, "rx");
      },
      dsRead() {
        if (!pw.ok || !check()) return -127;
        const t = converted ? value : 85;
        const raw = Math.round(t * 16) & 0xffff;
        const mask = 0xffff << (12 - res);
        const v16 = raw & mask & 0xffff;
        const cfg = 0x1f | ((res - 9) << 5);
        const sp = [v16 & 255, (v16 >> 8) & 255, 0x4b, 0x46, cfg, 0xff, 0x0c, 0x10];
        sp.push(crc8(sp));
        ctx.log(`Read Scratchpad 0xBE → ${sp.map(hex2).join(" ")} → ${t.toFixed(res === 12 ? 4 : 2)} °C · CRC ✓${converted ? "" : " (power-on value — no conversion yet!)"}`, "tx");
        return t;
      },
    } as DeviceModel;
  },
};

// =================================================================== MPU6050
const mpuPins = pinsWithDesc(bottomPins(["VCC", "GND", "SCL", "SDA", "XDA", "XCL", "AD0", "INT"], 10, 80), {
  VCC: "3.3–5 V (on-board 3.3 V regulator)",
  SCL: "I2C clock",
  SDA: "I2C data",
  XDA: "Aux I2C data (for an external magnetometer)",
  XCL: "Aux I2C clock",
  AD0: "Address select: LOW/open = 0x68, HIGH = 0x69",
  INT: "Interrupt output",
});

const mpu6050: PartDef = {
  type: "mpu6050",
  name: "MPU-6050 Accel + Gyro (GY-521)",
  category: "sensors",
  description: "6-axis IMU: 3-axis accelerometer (±2–16 g) and 3-axis gyroscope (±250–2000 °/s) on I2C (0x68). Wakes up in sleep mode — write 0 to PWR_MGMT_1 (0x6B) first.",
  w: 90,
  h: 80,
  pins: mpuPins,
  i2c: [0x68, 0x69],
  props: [
    { key: "roll", label: "Roll (tilt around X)", type: "slider", group: "env", default: 0, min: -90, max: 90, step: 1, unit: "°" },
    { key: "pitch", label: "Pitch (tilt around Y)", type: "slider", group: "env", default: 0, min: -90, max: 90, step: 1, unit: "°" },
    { key: "yawRate", label: "Rotation speed (Z)", type: "slider", group: "env", default: 0, min: -250, max: 250, step: 1, unit: "°/s" },
    { key: "shake", label: "Shake it", type: "momentary", group: "env", default: false },
    { key: "accelLong", label: "Forward acceleration (Y)", type: "slider", group: "env", default: 0, min: -10, max: 8, step: 0.1, unit: "m/s²", hint: "+ speeding up, − braking (Y arrow pointing to the front)" },
    { key: "accelLat", label: "Sideways acceleration (X)", type: "slider", group: "env", default: 0, min: -8, max: 8, step: 0.1, unit: "m/s²", hint: "Cornering force" },
    { key: "bump", label: "Impact / pothole", type: "momentary", group: "env", default: false },
    { key: "temp", label: "Ambient temperature", type: "slider", group: "env", default: 24, min: -20, max: 60, step: 0.5, unit: "°C" },
    { key: "followVehicle", label: "Mounted in the vehicle", type: "boolean", group: "config", default: true, hint: "Feels the acceleration, engine vibration and road noise of a Vehicle part on the workbench." },
  ],
  specs: { voltage: "3.3–5 V module", current: "3.9 mA", iface: "I2C 0x68 / 0x69 (400 kHz)", extra: [["Accel", "16-bit, ±2/4/8/16 g"], ["Gyro", "16-bit, ±250–2000 °/s"]] },
  keywords: "mpu6050 accelerometer gyroscope imu tilt gy-521",
  render: ({ part, vis }) => {
    const roll = Number(part.props.roll ?? 0);
    const pitch = Number(part.props.pitch ?? 0);
    const bx = 74 + clamp(roll / 90, -1, 1) * 7;
    const by = 32 + clamp(pitch / 90, -1, 1) * 7;
    return (
      <g>
        <ModuleBase w={90} h={80} color="#1d3f8f" />
        <Chip x={26} y={16} w={20} h={20} label="MPU6050" />
        <Smd x={20} y={44} />
        <Smd x={52} y={44} />
        <Smd x={36} y={48} w={6} h={3} color="#111" />
        <g stroke="#fff" strokeWidth={0.8} fill="none">
          <path d="M12 30 v-12 m-2 3 l2 -3 l2 3" />
          <path d="M12 30 h12 m-3 -2 l3 2 l-3 2" />
        </g>
        <Txt x={12} y={14} size={3.5}>Y</Txt>
        <Txt x={28} y={30} size={3.5}>X</Txt>
        <circle cx={74} cy={32} r={10} fill="rgba(0,0,0,0.35)" stroke="#9fb3d9" strokeWidth={0.6} />
        <line x1={64} y1={32} x2={84} y2={32} stroke="#9fb3d9" strokeWidth={0.3} />
        <line x1={74} y1={22} x2={74} y2={42} stroke="#9fb3d9" strokeWidth={0.3} />
        <circle cx={bx} cy={by} r={2.6} fill={vis.on ? "#76ff03" : "#7d8a6a"} />
        <SmdLed x={58} y={12} on={vis.on ? 1 : 0} color="#76ff03" />
        {vis.int && <circle cx={80} cy={70} r={3} fill="#f59e0b" opacity={0.9} />}
        <Txt x={45} y={57} size={4.2} weight={700}>GY-521</Txt>
        <BottomHeader pins={mpuPins} h={80} />
      </g>
    );
  },
  model: (ctx) => {
    let pw = { ok: false, v: 0, low: false };
    const regs = new Uint8Array(128);
    let ptr = 0;
    let prev = { r: 0, p: 0, t: 0 };
    const log = throttle(ctx, 600);
    const resetRegs = () => {
      regs.fill(0);
      regs[0x6b] = 0x40;
      regs[0x75] = 0x68;
    };
    resetRegs();
    const sample = () => {
      const now = ctx.now();
      const roll = Number(ctx.prop("roll"));
      const pitch = Number(ctx.prop("pitch"));
      const dt = Math.max(1, now - prev.t) / 1000;
      const dRoll = prev.t ? (roll - prev.r) / dt : 0;
      const dPitch = prev.t ? (pitch - prev.p) / dt : 0;
      prev = { r: roll, p: pitch, t: now };
      const shake = !!ctx.prop<boolean>("shake");
      const f = force();
      let ax = f.ax;
      let ay = f.ay;
      let az = f.az;
      ax += gauss() * 0.006 + 0.012;
      ay += gauss() * 0.006 - 0.008;
      az += gauss() * 0.008 + 0.02;
      let gx = dRoll + 0.82 + gauss() * 0.06;
      let gy = dPitch - 1.13 + gauss() * 0.06;
      let gz = Number(ctx.prop("yawRate")) + f.yaw + 0.41 + gauss() * 0.06;
      if (shake) {
        ax += gauss() * 1.6;
        ay += gauss() * 1.6;
        az += gauss() * 1.6;
        gx += gauss() * 180;
        gy += gauss() * 180;
        gz += gauss() * 180;
      }
      const aScale = [16384, 8192, 4096, 2048][(regs[0x1c] >> 3) & 3];
      const gScale = [131, 65.5, 32.8, 16.4][(regs[0x1b] >> 3) & 3];
      const s16 = (v: number) => clamp(Math.round(v), -32768, 32767);
      const tRaw = s16((Number(ctx.prop("temp")) + 2.3 + gauss() * 0.05 - 36.53) * 340);
      const vals = [s16(ax * aScale), s16(ay * aScale), s16(az * aScale), tRaw, s16(gx * gScale), s16(gy * gScale), s16(gz * gScale)];
      vals.forEach((v, i) => {
        const u = v & 0xffff;
        regs[0x3b + i * 2] = (u >> 8) & 255;
        regs[0x3c + i * 2] = u & 255;
      });
      return { ax, ay, az, gx, gy, gz, t: tRaw / 340 + 36.53 };
    };
    const addr = () => (high(ctx, "AD0", pw.v || 3.3, 0.5) ? 0x69 : 0x68);
    // ---- specific force in g (gravity from roll/pitch + vehicle dynamics), without sensor noise
    let bumpUntil = 0;
    let bumpSign = 1;
    let lastBump = false;
    let lastLog = { long: 0, lat: 0 };
    const vehicle = () => {
      if (!ctx.prop<boolean>("followVehicle")) return null;
      const t = performance.now();
      for (const m of vehicleMotion.values()) if (t - m.at < 400) return m;
      return null;
    };
    const force = () => {
      const R = (Number(ctx.prop("roll")) * Math.PI) / 180;
      const P = (Number(ctx.prop("pitch")) * Math.PI) / 180;
      const G = 9.80665;
      let ax = -Math.sin(P) + Number(ctx.prop("accelLat")) / G;
      let ay = Math.sin(R) * Math.cos(P) + Number(ctx.prop("accelLong")) / G;
      let az = Math.cos(R) * Math.cos(P);
      const veh = vehicle();
      let yaw = 0;
      if (veh) {
        ay += veh.accelLong / G;
        ax += veh.accelLat / G;
        yaw = veh.yawRate;
        if (veh.engine) {
          const vib = 0.012 + Math.min(0.05, veh.speedKmh / 2500);
          ax += gauss() * vib;
          ay += gauss() * vib * 0.6;
          az += gauss() * vib * 1.4;
        }
      }
      if (ctx.now() < bumpUntil) {
        az += 2.6 * bumpSign;
        ay -= 1.1;
      }
      return { ax, ay, az, yaw };
    };
    // ---- motion-detect interrupt state
    let lp = { ax: 0, ay: 0, az: 1 };
    let motCount = 0;
    let intPulseUntil = 0;
    let intLevel = false;
    let lastSampleAt = 0;
    const intActive = () => {
      const latched = !!(regs[0x37] & 0x20);
      const pending = (regs[0x3a] & regs[0x38] & 0x41) !== 0;
      return latched ? pending : ctx.now() < intPulseUntil;
    };
    const updateInt = () => {
      const lvl = pw.ok && intActive();
      if (lvl !== intLevel) {
        intLevel = lvl;
        ctx.vis({ int: lvl });
        ctx.invalidate();
      }
    };
    return {
      start() {
        resetRegs();
        ptr = 0;
        prev = { r: 0, p: 0, t: 0 };
        lp = { ax: 0, ay: 0, az: 1 };
        motCount = 0;
        intPulseUntil = 0;
        intLevel = false;
        lastSampleAt = 0;
        bumpUntil = 0;
      },
      onChange() {
        const was = pw.ok;
        pw = power(ctx, [2.375, 5.5]);
        if (!pw.ok && was) resetRegs();
        ctx.vis({ on: pw.ok });
        updateInt();
      },
      i2cAddr() {
        return pw.ok ? addr() : null;
      },
      drive(pin: string) {
        if (pin !== "INT" || !pw.ok) return null;
        const activeHigh = !(regs[0x37] & 0x80);
        const openDrain = !!(regs[0x37] & 0x40);
        const level = intLevel === activeHigh;
        if (openDrain && level) return null;
        return { v: level ? 3.3 : 0, strength: 2, r: 200, kind: "sensor" as const, src: "MPU-6050 INT" };
      },
      tick(dt: number) {
        if (!pw.ok) return;
        const now = ctx.now();
        const b = !!ctx.prop<boolean>("bump");
        if (b && !lastBump) {
          bumpUntil = now + 60;
          bumpSign = -bumpSign;
          ctx.log("impact: ≈2.8 g spike", "evt");
        }
        lastBump = b;
        const pm1 = regs[0x6b];
        const asleep = !!(pm1 & 0x40);
        if (asleep) return;
        // cycle mode samples at the LP_WAKE_CTRL rate (1.25 / 5 / 20 / 40 Hz)
        const cycle = !!(pm1 & 0x20);
        const period = cycle ? 1000 / [1.25, 5, 20, 40][(regs[0x6c] >> 6) & 3] : 10;
        if (now - lastSampleAt < period) return;
        const dts = Math.max(dt, now - lastSampleAt) / 1000;
        lastSampleAt = now;
        const f = force();
        if (ctx.prop<boolean>("shake")) {
          f.ax += gauss() * 1.6;
          f.ay += gauss() * 1.6;
          f.az += gauss() * 1.6;
        }
        f.ax += gauss() * 0.006;
        f.ay += gauss() * 0.006;
        f.az += gauss() * 0.008;
        // high-pass (ACCEL_CONFIG ACCEL_HPF bits) removes gravity: 5 Hz / 2.5 Hz / 1.25 Hz / 0.63 Hz / hold
        const hpf = regs[0x1c] & 7;
        const fc = [0, 5, 2.5, 1.25, 0.63, 0, 0, 0][hpf];
        const k = fc ? Math.min(1, 2 * Math.PI * fc * dts) : 0.02;
        const hp = { ax: f.ax - lp.ax, ay: f.ay - lp.ay, az: f.az - lp.az };
        lp = { ax: lp.ax + hp.ax * k, ay: lp.ay + hp.ay * k, az: lp.az + hp.az * k };
        const lsb = 0.002; // MOT_THR: 2 mg per LSB on the MPU-6050
        const thr = Math.max(1, regs[0x1f]) * lsb;
        const over = Math.abs(hp.ax) > thr || Math.abs(hp.ay) > thr || Math.abs(hp.az) > thr;
        motCount = over ? motCount + Math.max(1, Math.round(period)) : 0;
        if (over && motCount >= Math.max(1, regs[0x20]) && regs[0x38] & 0x40) {
          if (!(regs[0x3a] & 0x40)) {
            log("mot", `motion detected: |Δa| ${(Math.max(Math.abs(hp.ax), Math.abs(hp.ay), Math.abs(hp.az)) * 1000).toFixed(0)} mg > MOT_THR ${(thr * 1000).toFixed(0)} mg → INT ${regs[0x37] & 0x80 ? "LOW" : "HIGH"}`, "evt");
          }
          regs[0x3a] |= 0x40;
          intPulseUntil = now + 20; // 50 µs pulse when not latched (stretched to one sim step)
        }
        if (regs[0x38] & 0x01) regs[0x3a] |= 0x01; // DATA_RDY
        const veh = vehicle();
        const long = Number(ctx.prop("accelLong")) + (veh?.accelLong ?? 0);
        const lat = Number(ctx.prop("accelLat")) + (veh?.accelLat ?? 0);
        if (Math.abs(long - lastLog.long) > 1.2 || Math.abs(lat - lastLog.lat) > 1.2) {
          lastLog = { long, lat };
          log("dyn", `vehicle dynamics: longitudinal ${long.toFixed(1)} m/s² · lateral ${lastLog.lat.toFixed(1)} m/s²`, "evt");
        }
        updateInt();
      },
      i2cWrite(bytes: number[]) {
        if (!bytes.length) return;
        ptr = bytes[0] & 0x7f;
        const a = addr();
        for (let i = 1; i < bytes.length; i++) {
          const r = ptr;
          const v = bytes[i] & 255;
          if (r === 0x6b && v & 0x80) {
            resetRegs();
            ctx.log(`I2C 0x${hex2(a)} ← PWR_MGMT_1 = 0x${hex2(v)} (DEVICE_RESET)`, "rx");
          } else if ([0x19, 0x1a, 0x1b, 0x1c, 0x1f, 0x20, 0x23, 0x37, 0x38, 0x69, 0x6a, 0x6b, 0x6c].includes(r)) {
            regs[r] = v;
            const what =
              r === 0x6b
                ? v & 0x40
                  ? "sleep"
                  : v & 0x20
                    ? "cycle mode (low-power wake-on-motion)"
                    : "wake up"
                : r === 0x1c
                  ? `accel ±${[2, 4, 8, 16][(v >> 3) & 3]} g${v & 7 ? `, high-pass ${["", "5 Hz", "2.5 Hz", "1.25 Hz", "0.63 Hz", "", "", "hold"][v & 7]}` : ""}`
                  : r === 0x1b
                    ? `gyro ±${[250, 500, 1000, 2000][(v >> 3) & 3]} °/s`
                    : r === 0x1a
                      ? "DLPF"
                      : r === 0x1f
                        ? `MOT_THR ${v} (${v * 2} mg)`
                        : r === 0x20
                          ? `MOT_DUR ${v} ms`
                          : r === 0x37
                            ? `INT pin: active ${v & 0x80 ? "LOW" : "HIGH"}, ${v & 0x40 ? "open-drain" : "push-pull"}, ${v & 0x20 ? "latched" : "50 µs pulse"}`
                            : r === 0x38
                              ? `INT_ENABLE${v & 0x40 ? " MOT" : ""}${v & 0x01 ? " DATA_RDY" : ""}${v ? "" : " none"}`
                              : r === 0x6c
                                ? `PWR_MGMT_2 (wake ${[1.25, 5, 20, 40][(v >> 6) & 3]} Hz${v & 7 ? ", gyros standby" : ""})`
                                : "config";
            ctx.log(`I2C 0x${hex2(a)} ← reg 0x${hex2(r)} = 0x${hex2(v)} (${what})`, "rx");
          }
          ptr = (ptr + 1) & 0x7f;
        }
      },
      i2cRead(n: number) {
        const a = addr();
        const start = ptr;
        let s: ReturnType<typeof sample> | null = null;
        if (start <= 0x48 && start + n > 0x3b && !(regs[0x6b] & 0x40)) s = sample();
        const out: number[] = [];
        for (let i = 0; i < n; i++) {
          out.push(regs[ptr]);
          ptr = (ptr + 1) & 0x7f;
        }
        if (start <= 0x3a && start + n > 0x3a) {
          // INT_STATUS clears on read (and releases a latched INT)
          if (regs[0x3a]) ctx.log(`I2C 0x${hex2(a)} → INT_STATUS = 0x${hex2(regs[0x3a])} (cleared)`, "tx");
          regs[0x3a] = 0;
          intPulseUntil = 0;
          updateInt();
        }
        if (start === 0x75) ctx.log(`I2C 0x${hex2(a)} → WHO_AM_I = 0x${hex2(out[0])}`, "tx");
        else if (s)
          log(
            "data",
            `I2C 0x${hex2(a)} → ${n} bytes from 0x${hex2(start)}: ax=${s.ax.toFixed(2)}g ay=${s.ay.toFixed(2)}g az=${s.az.toFixed(2)}g · T=${s.t.toFixed(1)}°C · gx=${s.gx.toFixed(1)} gy=${s.gy.toFixed(1)} gz=${s.gz.toFixed(1)} °/s`,
          );
        else if (start <= 0x48 && start + n > 0x3b && regs[0x6b] & 0x40) log("sleep", `I2C 0x${hex2(a)} → data registers read while asleep (all zero) — write 0x00 to PWR_MGMT_1 (0x6B) to wake it`, "warn");
        return out;
      },
    } as DeviceModel;
  },
};

// ==================================================================== BMP280
const bmpPins = pinsWithDesc(bottomPins(["VCC", "GND", "SCL", "SDA", "CSB", "SDO"], 10, 60), {
  VCC: "1.8–3.6 V only (this module has no regulator)",
  SCL: "I2C clock / SPI SCK",
  SDA: "I2C data / SPI MOSI",
  CSB: "Chip select: leave open (pulled HIGH) for I2C. Tie LOW → SPI mode",
  SDO: "I2C address: LOW/open = 0x76, HIGH = 0x77 (SPI MISO)",
});

const BMP_CAL = { T1: 27504, T2: 26435, T3: -1000, P1: 36477, P2: -10685, P3: 3024, P4: 2855, P5: 140, P6: -7, P7: 15500, P8: -14600, P9: 6000 };
function bmpCompT(adc: number) {
  const c = BMP_CAL;
  const v1 = (adc / 16384 - c.T1 / 1024) * c.T2;
  const v2 = (adc / 131072 - c.T1 / 8192) ** 2 * c.T3;
  const tf = v1 + v2;
  return { t: tf / 5120, tf };
}
function bmpCompP(adc: number, tf: number) {
  const c = BMP_CAL;
  let v1 = tf / 2 - 64000;
  let v2 = (v1 * v1 * c.P6) / 32768;
  v2 = v2 + v1 * c.P5 * 2;
  v2 = v2 / 4 + c.P4 * 65536;
  v1 = ((c.P3 * v1 * v1) / 524288 + c.P2 * v1) / 524288;
  v1 = (1 + v1 / 32768) * c.P1;
  if (v1 === 0) return 0;
  let p = 1048576 - adc;
  p = ((p - v2 / 4096) * 6250) / v1;
  v1 = (c.P9 * p * p) / 2147483648;
  v2 = (p * c.P8) / 32768;
  return p + (v1 + v2 + c.P7) / 16;
}
function bmpRaw(t: number, pPa: number) {
  let lo = 0;
  let hi = 1 << 20;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (bmpCompT(mid).t < t) lo = mid;
    else hi = mid;
  }
  const adcT = Math.round(lo);
  const tf = bmpCompT(adcT).tf;
  lo = 0;
  hi = 1 << 20;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (bmpCompP(mid, tf) > pPa) lo = mid;
    else hi = mid;
  }
  return { adcT, adcP: Math.round(lo) };
}

const bmp280: PartDef = {
  type: "bmp280",
  name: "BMP280 Pressure & Temp",
  category: "sensors",
  description: "Bosch barometric pressure (300–1100 hPa, ±1 hPa) and temperature sensor on I2C. This purple module is 3.3 V only. Address is 0x76 with SDO low — note Adafruit's library defaults to 0x77.",
  w: 70,
  h: 60,
  pins: bmpPins,
  i2c: [0x76, 0x77],
  props: [
    { key: "temp", label: "Temperature", type: "slider", group: "env", default: 23, min: -40, max: 85, step: 0.1, unit: "°C" },
    { key: "pressure", label: "Air pressure", type: "slider", group: "env", default: 1013.25, min: 950, max: 1050, step: 0.05, unit: "hPa", hint: "−1 hPa ≈ +8.4 m altitude" },
  ],
  specs: { voltage: "1.8–3.6 V", current: "2.7 µA @1 Hz", iface: "I2C 0x76/0x77 or SPI", extra: [["Pressure", "±1 hPa (±8 m)"], ["Temp", "±1 °C"]] },
  keywords: "bmp280 pressure barometer altitude temperature bosch",
  render: ({ vis }) => (
    <g>
      <ModuleBase w={70} h={60} color="#6a2c91" holes={false} />
      <Hole x={8} y={9} r={2.4} />
      <Hole x={62} y={9} r={2.4} />
      <rect x={27} y={10} width={16} height={14} rx={1} fill="url(#steel)" stroke="#888" strokeWidth={0.5} />
      <circle cx={31} cy={14} r={1.2} fill="#333" />
      <Smd x={18} y={24} />
      <Smd x={52} y={24} />
      <Txt x={35} y={32} size={4} weight={700}>GY-BMP280</Txt>
      {vis.on && <circle cx={58} cy={30} r={1.4} fill="#76ff03" />}
      <BottomHeader pins={bmpPins} h={60} />
    </g>
  ),
  model: (ctx) => {
    let pw = { ok: false, v: 0, low: false };
    const regs = new Uint8Array(256);
    let ptr = 0;
    const nt = drift(0.04, 0.01);
    const np = drift(2.5, 0.01);
    const log = throttle(ctx, 800);
    const reset = () => {
      regs.fill(0);
      regs[0xd0] = 0x58;
      regs[0xf3] = 0;
      const c = BMP_CAL;
      const cal = [c.T1, c.T2, c.T3, c.P1, c.P2, c.P3, c.P4, c.P5, c.P6, c.P7, c.P8, c.P9];
      cal.forEach((v, i) => {
        const u = v & 0xffff;
        regs[0x88 + i * 2] = u & 255;
        regs[0x89 + i * 2] = (u >> 8) & 255;
      });
      regs[0xf7] = 0x80;
      regs[0xfa] = 0x80;
    };
    reset();
    const spiMode = () => {
      const s = ctx.sig("CSB");
      return s.strength >= 2 && Number.isFinite(s.v) && s.v < 0.8;
    };
    const read = () => {
      const t = Number(ctx.prop("temp")) + nt();
      const p = Number(ctx.prop("pressure")) * 100 + np();
      return { t, p };
    };
    const fillData = () => {
      if ((regs[0xf4] & 3) === 0) return;
      const { t, p } = read();
      const { adcT, adcP } = bmpRaw(t, p);
      regs[0xf7] = (adcP >> 12) & 255;
      regs[0xf8] = (adcP >> 4) & 255;
      regs[0xf9] = (adcP & 15) << 4;
      regs[0xfa] = (adcT >> 12) & 255;
      regs[0xfb] = (adcT >> 4) & 255;
      regs[0xfc] = (adcT & 15) << 4;
    };
    return {
      start() {
        reset();
        ptr = 0;
      },
      onChange() {
        const was = pw.ok;
        pw = power(ctx, [1.8, 3.6]);
        if (!pw.ok && was) reset();
        ctx.problem("spi", pw.ok && spiMode() ? "BMP280 CSB is tied LOW, which switches the chip to SPI mode — it will not answer on I2C. Leave CSB unconnected (or HIGH) for I2C." : null, "warn");
        ctx.vis({ on: pw.ok });
      },
      i2cAddr() {
        if (!pw.ok || spiMode()) return null;
        return high(ctx, "SDO", pw.v, 0.5) ? 0x77 : 0x76;
      },
      i2cWrite(bytes: number[]) {
        if (!bytes.length) return;
        ptr = bytes[0] & 255;
        for (let i = 0; i + 1 < bytes.length; i += 2) {
          const r = bytes[i] & 255;
          const v = bytes[i + 1] & 255;
          if (r === 0xe0 && v === 0xb6) {
            reset();
            ctx.log("I2C ← soft reset (0xE0 = 0xB6)", "rx");
          } else if (r === 0xf4 || r === 0xf5) {
            regs[r] = v;
            ctx.log(`I2C ← reg 0x${hex2(r)} = 0x${hex2(v)} (${r === 0xf4 ? `ctrl_meas: mode ${["sleep", "forced", "forced", "normal"][v & 3]}` : "config"})`, "rx");
          }
        }
      },
      i2cRead(n: number) {
        const start = ptr;
        if (start <= 0xfc && start + n > 0xf7) fillData();
        const out: number[] = [];
        for (let i = 0; i < n; i++) out.push(regs[(ptr + i) & 255]);
        ptr = (ptr + n) & 255;
        if (start === 0xd0) ctx.log(`I2C → chip_id = 0x${hex2(out[0])} (BMP280)`, "tx");
        else if (start >= 0xf7) log("raw", `I2C → burst read 0x${hex2(start)}[${n}]: ${out.map(hex2).join(" ")}`, "tx");
        return out;
      },
      bmpRead() {
        if (!pw.ok) return { t: NaN, p: NaN };
        const { t, p } = read();
        const { adcT, adcP } = bmpRaw(t, p);
        const bytes = [(adcP >> 12) & 255, (adcP >> 4) & 255, (adcP & 15) << 4, (adcT >> 12) & 255, (adcT >> 4) & 255, (adcT & 15) << 4];
        log("read", `I2C → burst read 0xF7[6]: ${bytes.map(hex2).join(" ")} → ${t.toFixed(2)} °C · ${(p / 100).toFixed(2)} hPa`, "tx");
        return { t: bmpCompT(adcT).t, p: bmpCompP(adcP, bmpCompT(adcT).tf) };
      },
    } as DeviceModel;
  },
};

// ============================================================ LM393 modules
interface Lm393Opts {
  type: string;
  name: string;
  description: string;
  keywords: string;
  color: string;
  props: PartDef["props"];
  range: [number, number];
  defThreshold: number;
  specs: PartDef["specs"];
  /** AO as a fraction of VCC (0..1); `t` = ms since power-on */
  ao(ctx: ModelCtx, t: number, vcc: number): number;
  /** DO active (pulled LOW) */
  trig(frac: number, thr: number, ctx: ModelCtx): boolean;
  /** human-readable value for logs */
  describe(ctx: ModelCtx, frac: number, vcc: number): string;
  head(p: RenderProps): ReactNode;
  continuous?: boolean;
  doHint: string;
  aoHint: string;
  onPower?(ctx: ModelCtx, v: number): void;
  start?(ctx: ModelCtx): void;
  onProp?(ctx: ModelCtx, key: string): void;
}

function lm393(o: Lm393Opts): PartDef {
  const h = 110;
  const pins = pinsWithDesc(bottomPins(["VCC", "GND", "DO", "AO"], 10, h), {
    VCC: `${o.range[0]}–${o.range[1]} V`,
    GND: "Ground",
    DO: o.doHint,
    AO: o.aoHint,
  });
  return {
    type: o.type,
    name: o.name,
    category: "sensors",
    description: o.description,
    w: 50,
    h,
    pins,
    props: [...(o.props ?? []), { key: "threshold", label: "DO threshold (blue trim pot)", type: "slider", group: "config", default: o.defThreshold, min: 0, max: 100, step: 1, unit: "%" }],
    specs: o.specs,
    keywords: o.keywords,
    render: (p) => {
      const { vis } = p;
      return (
        <g>
          <ModuleBase w={50} h={h} color={o.color} holes={false} />
          <Hole x={25} y={52} r={2.4} />
          {o.head(p)}
          <Chip x={14} y={58} w={14} h={10} label="393" pins={4} />
          <TrimPot x={36} y={63} />
          <SmdLed x={14} y={78} on={vis.on ? 1 : 0} color="#ff3b30" />
          <SmdLed x={36} y={78} on={vis.on && vis.trig ? 1 : 0} color="#4caf50" />
          <Txt x={14} y={84} size={3}>PWR</Txt>
          <Txt x={36} y={84} size={3}>DO</Txt>
          <BottomHeader pins={pins} h={h} />
        </g>
      );
    },
    model: (ctx) => {
      let pw = { ok: false, v: 0, low: false };
      let upAt = 0;
      let frac = 0;
      let trig = false;
      let lastKey = "";
      const log = throttle(ctx, 1000);
      const compute = () => {
        if (!pw.ok) return;
        const t = ctx.now() - upAt;
        const f = clamp(o.ao(ctx, t, pw.v), 0, 1);
        const thr = Number(ctx.prop("threshold"));
        const tg = o.trig(f, thr, ctx);
        const changed = Math.abs(f - frac) > 0.0015 || tg !== trig;
        if (tg !== trig && ctx.running()) ctx.log(`DO → ${tg ? "LOW (triggered)" : "HIGH"} · AO ${(f * pw.v).toFixed(2)} V · ${o.describe(ctx, f, pw.v)}`, "evt");
        frac = f;
        trig = tg;
        const key = `${pw.ok}|${trig}`;
        if (key !== lastKey) {
          lastKey = key;
          ctx.vis({ on: pw.ok, trig });
        }
        return changed;
      };
      return {
        start() {
          upAt = ctx.now();
          frac = 0;
          trig = false;
          lastKey = "";
          o.start?.(ctx);
        },
        drive(pin) {
          if (!pw.ok) return null;
          if (pin === "AO") return sensorOut(frac * pw.v, 1000, "AO");
          if (pin === "DO") return sensorOut(trig ? 0.1 : pw.v, 1000, "DO");
          return null;
        },
        onChange() {
          const was = pw.ok;
          pw = power(ctx, o.range);
          if (pw.ok && !was) upAt = ctx.now();
          o.onPower?.(ctx, pw.v);
          if (!pw.ok) {
            if (lastKey !== "off") {
              lastKey = "off";
              ctx.vis({ on: false, trig: false });
            }
            return;
          }
          compute();
        },
        onProp(key: string) {
          o.onProp?.(ctx, key);
          if (pw.ok && compute()) ctx.invalidate();
        },
        tick() {
          if (!pw.ok) return;
          if (compute()) ctx.invalidate();
          log("ao", `AO ${(frac * pw.v).toFixed(2)} V · DO ${trig ? "LOW" : "HIGH"} · ${o.describe(ctx, frac, pw.v)}`, "tx");
        },
      } as DeviceModel;
    },
  };
}

const ldrR = (lux: number) => 10000 * Math.pow(Math.max(lux, 0.05) / 10, -0.7);
const ldrN = drift(0.004, 0.02);
const ldr = lm393({
  type: "ldr-module",
  name: "Light Sensor (LDR module)",
  description: "Photoresistor (GL5528) in a divider with 10 kΩ plus an LM393 comparator. AO voltage FALLS as light increases; DO goes LOW when it's brighter than the trim-pot threshold.",
  keywords: "ldr light photoresistor lux brightness photocell",
  color: "#1f4fa0",
  props: [{ key: "lux", label: "Light level", type: "slider", group: "env", default: 300, min: 0.1, max: 20000, step: 0.1, unit: "lux", log: true, hint: "dark room ≈ 1 · office ≈ 400 · daylight ≈ 10 000+" }],
  range: [3.3, 5],
  defThreshold: 50,
  specs: { voltage: "3.3–5 V", current: "~1 mA", iface: "Analog AO + digital DO (active LOW)", extra: [["LDR", "GL5528: ~10 kΩ @10 lux, ~1 MΩ dark"]] },
  ao: (ctx) => {
    const r = ldrR(Number(ctx.prop("lux")));
    return r / (r + 10000) + ldrN();
  },
  trig: (f, thr) => f < 1 - thr / 100,
  describe: (ctx) => `~${Math.round(Number(ctx.prop("lux")))} lux`,
  doHint: "Digital out: LOW when brighter than the threshold",
  aoHint: "Analog out: lower voltage = more light",
  head: ({ part }) => {
    const lux = Number(part.props.lux ?? 300);
    const b = clamp(Math.log10(lux + 1) / 4.3, 0, 1);
    return (
      <g>
        {b > 0.15 && <circle cx={25} cy={20} r={14 + 10 * b} fill="#fff59d" opacity={0.35 * b} filter="url(#glowBig)" />}
        <line x1={20} y1={30} x2={20} y2={42} stroke="#b8bcc2" strokeWidth={1.2} />
        <line x1={30} y1={30} x2={30} y2={42} stroke="#b8bcc2" strokeWidth={1.2} />
        <circle cx={25} cy={22} r={10} fill="#e8d6b0" stroke="#9a8560" strokeWidth={0.6} />
        <path d="M18 18 h14 M18 21 h14 M18 24 h14 M18 27 h14" stroke="#b5482a" strokeWidth={1.2} />
        <path d="M18 18 v3 M32 21 v3 M18 24 v3" stroke="#b5482a" strokeWidth={1.2} />
      </g>
    );
  },
});

const mq2 = lm393({
  type: "mq2-gas",
  name: "Gas / Smoke Sensor (MQ-2)",
  description: "Heated tin-dioxide sensor for LPG, propane, methane, hydrogen and smoke. AO rises with gas concentration. The heater draws ~150 mA at 5 V and needs ~20 s to stabilise (real: minutes; 24 h burn-in when new).",
  keywords: "mq2 gas smoke lpg methane air quality",
  color: "#1f4fa0",
  props: [
    { key: "ppm", label: "Gas concentration", type: "slider", group: "env", default: 0, min: 0, max: 10000, step: 10, unit: "ppm", hint: "0 = clean air" },
    { key: "smoke", label: "Blow smoke", type: "momentary", group: "env", default: false },
  ],
  range: [4.8, 5.2],
  defThreshold: 45,
  specs: { voltage: "5 V (heater)", current: "≈150 mA", iface: "Analog AO + digital DO (active LOW)", extra: [["Range", "200–10 000 ppm"], ["Warm-up", "≈20 s here (real 1–2 min)"]] },
  ao: (ctx, t, vcc) => {
    const ppm = Number(ctx.prop("ppm")) + (ctx.prop<boolean>("smoke") ? 4000 : 0);
    let ratio = ppm <= 0 ? 9.8 : Math.min(9.8, 21.3 * Math.pow(ppm, -0.47));
    const heat = vcc < 4.5 ? 0.45 : 1;
    const warm = 1 - Math.exp(-t / 6000);
    ratio *= 0.12 + 0.88 * warm * heat;
    const rs = 10000 * ratio * (1 + gauss() * 0.01);
    const rl = 4700;
    return rl / (rl + rs);
  },
  trig: (f, thr) => f > thr / 100,
  describe: (ctx, f) => {
    const ppm = Number(ctx.prop("ppm")) + (ctx.prop<boolean>("smoke") ? 4000 : 0);
    return ppm > 0 ? `~${Math.round(ppm)} ppm` : f > 0.12 ? "heater warming up" : "clean air";
  },
  onPower: (ctx, v) => {
    if (v > 0.5 && v < 4.5) ctx.problem("heater", `MQ-2 heater needs 5 V (it draws ~150 mA). At ${v.toFixed(1)} V the element never reaches temperature and readings are meaningless.`, "warn");
    else ctx.problem("heater", null);
  },
  doHint: "Digital out: LOW when gas exceeds the threshold",
  aoHint: "Analog out: higher voltage = more gas",
  head: ({ part, vis }) => {
    const smoke = !!part.props.smoke || Number(part.props.ppm ?? 0) > 2000;
    return (
      <g>
        <circle cx={25} cy={24} r={21} fill="#c7c9cc" stroke="#888" strokeWidth={0.6} />
        <circle cx={25} cy={24} r={16} fill="url(#steel)" />
        {Array.from({ length: 7 }, (_, i) => (
          <line key={`h${i}`} x1={11} y1={14 + i * 3.3} x2={39} y2={14 + i * 3.3} stroke="#999" strokeWidth={0.6} />
        ))}
        {Array.from({ length: 7 }, (_, i) => (
          <line key={`v${i}`} x1={15 + i * 3.3} y1={10} x2={15 + i * 3.3} y2={38} stroke="#999" strokeWidth={0.6} />
        ))}
        {vis.on && <circle cx={25} cy={24} r={6} fill="#ff7043" opacity={0.25} filter="url(#glow)" />}
        {smoke && (
          <g opacity={0.6}>
            <circle cx={14} cy={4} r={6} fill="#9e9e9e" />
            <circle cx={24} cy={0} r={7} fill="#bdbdbd" />
            <circle cx={35} cy={5} r={5} fill="#9e9e9e" />
          </g>
        )}
      </g>
    );
  },
});

const sound = lm393({
  type: "sound-sensor",
  name: "Sound Sensor (KY-038)",
  description: "Electret microphone + amplifier + comparator. AO is the raw audio waveform riding on ~VCC/2 (sample it fast and look at the peak-to-peak swing); DO pulses LOW on loud sounds. Can listen to your real microphone.",
  keywords: "sound microphone mic clap noise ky-038 audio",
  color: "#1f4fa0",
  props: [
    { key: "db", label: "Ambient sound level", type: "slider", group: "env", default: 45, min: 30, max: 110, step: 1, unit: "dB", hint: "quiet room ≈ 40 · speech ≈ 60 · clap ≈ 100" },
    { key: "clap", label: "Clap!", type: "momentary", group: "env", default: false },
    { key: "mic", label: "Use my computer microphone", type: "boolean", group: "env", default: false },
  ],
  range: [3.3, 5.5],
  defThreshold: 55,
  continuous: true,
  specs: { voltage: "3.3–5 V", current: "~4 mA", iface: "Analog waveform AO + digital DO (active LOW)" },
  ao: (ctx) => {
    let amp = Math.pow(clamp((Number(ctx.prop("db")) - 38) / 72, 0, 1), 1.6);
    if (ctx.prop<boolean>("clap")) amp = Math.max(amp, 0.95);
    if (ctx.prop<boolean>("mic")) amp = Math.max(amp, clamp(audio.micLevel() * 1.4, 0, 1));
    return 0.5 + 0.48 * amp * Math.sin(Math.random() * Math.PI * 2) + gauss() * 0.002;
  },
  trig: (f, thr) => Math.abs(f - 0.5) * 2.1 > 1 - thr / 100 + 0.05,
  describe: (ctx) => `${ctx.prop<boolean>("clap") ? "CLAP ~100" : ctx.prop<number>("db")} dB${ctx.prop<boolean>("mic") ? " (mic)" : ""}`,
  start: (ctx) => {
    if (ctx.prop<boolean>("mic") && ctx.running()) void audio.enableMic();
  },
  onProp: (ctx, key) => {
    if (key === "mic" && ctx.prop<boolean>("mic")) void audio.enableMic();
  },
  doHint: "Digital out: pulses LOW on sounds louder than the threshold",
  aoHint: "Analog out: audio waveform centred on ~VCC/2",
  head: ({ part }) => {
    const loud = !!part.props.clap;
    return (
      <g>
        {loud &&
          [0, 1, 2].map((i) => <path key={i} d={`M${12 - i * 4} ${6 - i * 3} Q25 ${-6 - i * 5} ${38 + i * 4} ${6 - i * 3}`} stroke="#ffeb3b" strokeWidth={1.3} fill="none" opacity={0.9 - i * 0.25} />)}
        <circle cx={25} cy={22} r={13} fill="#2a2a2a" stroke="#555" strokeWidth={0.8} />
        <circle cx={25} cy={22} r={9} fill="#3c3c3c" />
        {Array.from({ length: 5 }, (_, r) => Array.from({ length: 5 }, (_, c) => <circle key={`${r}${c}`} cx={19 + c * 3} cy={16 + r * 3} r={0.7} fill="#1a1a1a" />))}
        {part.props.mic ? (
          <Txt x={25} y={42} size={4} fill="#ffeb3b">
            🎤 live
          </Txt>
        ) : null}
      </g>
    );
  },
});

const flame = lm393({
  type: "flame-sensor",
  name: "Flame Sensor (IR 760–1100 nm)",
  description: "IR photodiode tuned to the flicker of flames. AO voltage drops as flame intensity rises; DO goes LOW when a flame is detected (range ≈ 80 cm, 60° cone).",
  keywords: "flame fire infrared ir detector",
  color: "#1f4fa0",
  props: [{ key: "flame", label: "Flame intensity", type: "slider", group: "env", default: 0, min: 0, max: 100, step: 1, unit: "%" }],
  range: [3.3, 5.5],
  defThreshold: 30,
  specs: { voltage: "3.3–5 V", iface: "Analog AO + digital DO (active LOW)", extra: [["Spectrum", "760–1100 nm"], ["Range", "≈ 80 cm"]] },
  ao: (ctx) => {
    const lvl = Number(ctx.prop("flame")) / 100;
    const flicker = lvl > 0 ? (Math.random() - 0.5) * 0.06 * lvl : 0;
    return 0.97 - 0.9 * lvl + flicker + gauss() * 0.003;
  },
  trig: (f, thr) => 1 - f > thr / 100 + 0.03,
  describe: (ctx) => `flame ${ctx.prop<number>("flame")} %`,
  doHint: "Digital out: LOW when a flame is detected",
  aoHint: "Analog out: lower voltage = stronger IR (flame)",
  head: ({ part }) => {
    const lvl = Number(part.props.flame ?? 0) / 100;
    return (
      <g>
        {lvl > 0 && (
          <g transform={`translate(25 ${-2 - 8 * lvl}) scale(${0.6 + 0.6 * lvl})`}>
            <circle cx={0} cy={0} r={14} fill="#ff9800" opacity={0.4} filter="url(#glowBig)" />
            <path d="M0 -14 C8 -4 9 4 0 10 C-9 4 -8 -4 0 -14 Z" fill="#ff6d00" />
            <path d="M0 -6 C4 0 4 4 0 8 C-4 4 -4 0 0 -6 Z" fill="#ffeb3b" />
          </g>
        )}
        <line x1={21} y1={32} x2={21} y2={44} stroke="#b8bcc2" strokeWidth={1.2} />
        <line x1={29} y1={32} x2={29} y2={44} stroke="#b8bcc2" strokeWidth={1.2} />
        <path d="M17 32 V20 A8 8 0 0 1 33 20 V32 Z" fill="#141414" />
        <path d="M20 18 A5 5 0 0 1 25 14" stroke="#666" strokeWidth={1.2} fill="none" />
      </g>
    );
  },
});

const rain = lm393({
  type: "rain-sensor",
  name: "Rain / Water Sensor (FC-37)",
  description: "Comb-trace plate whose resistance drops when wet, plus an LM393 board. AO falls as the plate gets wetter; DO goes LOW when wetness passes the threshold. Tip: power it only while reading to slow electrode corrosion.",
  keywords: "rain water drop wet leak fc-37 yl-83",
  color: "#1f4fa0",
  props: [{ key: "wetness", label: "Water on plate", type: "slider", group: "env", default: 0, min: 0, max: 100, step: 1, unit: "%" }],
  range: [3.3, 5.5],
  defThreshold: 30,
  specs: { voltage: "3.3–5 V", iface: "Analog AO + digital DO (active LOW)" },
  ao: (ctx) => {
    const w = Number(ctx.prop("wetness")) / 100;
    return 0.98 - 0.82 * Math.pow(w, 0.7) + gauss() * 0.004;
  },
  trig: (f, thr) => 1 - f > thr / 100 + 0.02,
  describe: (ctx) => `wetness ${ctx.prop<number>("wetness")} %`,
  doHint: "Digital out: LOW when wet",
  aoHint: "Analog out: lower voltage = wetter",
  head: ({ part }) => {
    const w = Number(part.props.wetness ?? 0) / 100;
    return (
      <g>
        <rect x={4} y={2} width={42} height={42} rx={1.5} fill="#1b3d7a" stroke="#0e2450" strokeWidth={0.5} />
        {Array.from({ length: 8 }, (_, i) => (
          <path key={i} d={`M${i % 2 ? 42 : 8} ${6 + i * 4.8} H${i % 2 ? 12 : 38}`} stroke="#d8b23a" strokeWidth={1.4} />
        ))}
        <path d="M8 6 V40 M42 6 V40" stroke="#d8b23a" strokeWidth={1.4} />
        {Array.from({ length: Math.round(w * 10) }, (_, i) => (
          <ellipse key={i} cx={10 + ((i * 17) % 30)} cy={8 + ((i * 11) % 32)} rx={2.6} ry={2} fill="#bbdefb" opacity={0.85} />
        ))}
      </g>
    );
  },
});

// ============================================================ soil moisture
const soilPins = pinsWithDesc(bottomPins(["AOUT", "VCC", "GND"], 20, 160), {
  AOUT: "Analog out: ≈2.75 V dry … ≈1.25 V in water (independent of VCC)",
  VCC: "3.3–5.5 V (on-board 3.3 V regulator)",
  GND: "Ground",
});

const soil: PartDef = {
  type: "soil-moisture",
  name: "Capacitive Soil Moisture v1.2",
  category: "sensors",
  description: "Capacitive probe (no exposed metal, doesn't corrode). Output voltage DROPS as soil gets wetter: ≈2.75 V in air/dry soil, ≈1.25 V in water. Calibrate dry/wet ADC values for your board.",
  w: 60,
  h: 160,
  pins: soilPins,
  props: [{ key: "moisture", label: "Soil moisture", type: "slider", group: "env", default: 35, min: 0, max: 100, step: 1, unit: "%" }],
  specs: { voltage: "3.3–5.5 V", current: "5 mA", iface: "Analog", extra: [["Output", "≈2.75 V dry → 1.25 V wet"]] },
  keywords: "soil moisture plant water capacitive garden",
  render: ({ part, vis }) => {
    const m = Number(part.props.moisture ?? 35) / 100;
    return (
      <g>
        <path d="M6 150 V56 L6 18 L30 0 L54 18 V150 Z" fill="#161616" stroke="#000" strokeWidth={0.6} />
        <path d="M12 24 L30 10 L48 24 V96 H12 Z" fill="#1d1d1d" stroke="#c9a227" strokeWidth={0.4} opacity={0.8} />
        <rect x={0} y={0} width={60} height={86} fill={`rgb(${110 - 50 * m},${76 - 36 * m},${44 - 20 * m})`} opacity={0.55} />
        {Array.from({ length: Math.round(m * 8) }, (_, i) => (
          <ellipse key={i} cx={10 + ((i * 13) % 40)} cy={20 + ((i * 23) % 60)} rx={2} ry={1.4} fill="#90caf9" opacity={0.8} />
        ))}
        <line x1={0} y1={86} x2={60} y2={86} stroke="#6d4c41" strokeWidth={1} strokeDasharray="3 2" />
        <Txt x={30} y={92} size={3.4} fill="#bbb">
          soil line
        </Txt>
        <Chip x={22} y={104} w={16} h={10} label="555" />
        <Smd x={16} y={124} />
        <Smd x={44} y={124} />
        <Txt x={30} y={134} size={3.6} fill="#ddd">v1.2</Txt>
        {vis.on && <circle cx={46} cy={108} r={1.4} fill="#76ff03" />}
        <rect x={14} y={140} width={32} height={10} fill="#f2f2f2" rx={1} />
        {soilPins.map((p) => (
          <rect key={p.id} x={p.x - 1.2} y={146} width={2.4} height={14} fill="url(#goldV)" />
        ))}
        {soilPins.map((p) => (
          <Txt key={p.id + "l"} x={p.x} y={136} size={3} fill="#ddd">
            {p.label}
          </Txt>
        ))}
      </g>
    );
  },
  model: (ctx) => {
    let pw = { ok: false, v: 0, low: false };
    let v = 2.75;
    const n = drift(0.008, 0.02);
    const log = throttle(ctx, 1000);
    const calc = () => 2.75 - 1.5 * clamp(Number(ctx.prop("moisture")) / 100, 0, 1) + n();
    return {
      drive(pin) {
        if (pin !== "AOUT" || !pw.ok) return null;
        return sensorOut(v, 10000, "AOUT");
      },
      onChange() {
        pw = power(ctx, [3.3, 5.5]);
        v = calc();
        ctx.vis({ on: pw.ok });
      },
      onProp() {
        v = calc();
        ctx.invalidate();
      },
      tick() {
        if (!pw.ok) return;
        const nv = calc();
        if (Math.abs(nv - v) > 0.003) {
          v = nv;
          ctx.invalidate();
        }
        log("ao", `AOUT ${v.toFixed(3)} V · moisture ≈ ${ctx.prop<number>("moisture")} %`, "tx");
      },
    };
  },
};

// ============================================================== small digital
interface DigiOpts {
  type: string;
  name: string;
  description: string;
  keywords: string;
  labels: string[];
  outPin: string;
  descs: Record<string, string>;
  w: number;
  h: number;
  color: string;
  props: PartDef["props"];
  range: [number, number];
  specs: PartDef["specs"];
  /** returns true when the sensor is "active" */
  active(ctx: ModelCtx): boolean;
  activeHigh: boolean;
  /** output HIGH voltage (defaults to VCC) */
  vHigh?: number;
  logOn: string;
  logOff: string;
  ledWhenActive?: boolean;
  draw(p: RenderProps): ReactNode;
  lowHint?: string;
}

function digital(o: DigiOpts): PartDef {
  const ids = o.labels.map((l) => (l === "I/O" ? "IO" : l));
  const pins = pinsWithDesc(
    o.labels.map((l, i) => ({ ...bottomPins([l], 10 + i * 10, o.h)[0], id: ids[i] })),
    o.descs,
  );
  return {
    type: o.type,
    name: o.name,
    category: "sensors",
    description: o.description,
    w: o.w,
    h: o.h,
    pins,
    props: o.props,
    specs: o.specs,
    keywords: o.keywords,
    render: (p) => (
      <g>
        <ModuleBase w={o.w} h={o.h} color={o.color} holes={false} />
        {o.draw(p)}
        <BottomHeader pins={pins} h={o.h} />
      </g>
    ),
    model: (ctx) => {
      let pw = { ok: false, v: 0, low: false };
      let act = false;
      let lastKey = "";
      const outV = () => (o.vHigh ?? pw.v);
      const update = () => {
        const a = pw.ok && o.active(ctx);
        if (a !== act) {
          act = a;
          if (ctx.running()) ctx.log(`${o.outPin === "IO" ? "I/O" : o.outPin} → ${(a ? o.activeHigh : !o.activeHigh) ? "HIGH" : "LOW"} · ${a ? o.logOn : o.logOff}`, "evt");
          ctx.invalidate();
        }
        const key = `${pw.ok}|${act}`;
        if (key !== lastKey) {
          lastKey = key;
          ctx.vis({ on: pw.ok, act });
        }
      };
      return {
        start() {
          act = false;
          lastKey = "";
        },
        drive(pin) {
          if (pin !== o.outPin || !pw.ok) return null;
          const hi = act ? o.activeHigh : !o.activeHigh;
          return sensorOut(hi ? outV() : 0.05, 330, o.outPin);
        },
        onChange() {
          pw = power(ctx, o.range);
          if (pw.low && o.lowHint) ctx.problem("power", o.lowHint, "warn");
          update();
        },
        onProp() {
          update();
        },
        tick() {
          update();
        },
      };
    },
  };
}

const irObstacle = digital({
  type: "ir-obstacle",
  name: "IR Obstacle Sensor (FC-51)",
  description: "IR LED + photodiode pair. OUT goes LOW when something reflective is within the set range (2–30 cm, adjusted by the trim pot). Black objects reflect poorly.",
  keywords: "ir infrared obstacle avoidance proximity fc-51 line",
  labels: ["OUT", "GND", "VCC"],
  outPin: "OUT",
  descs: { OUT: "Digital out: LOW when an obstacle is detected", VCC: "3.3–5 V", GND: "Ground" },
  w: 40,
  h: 100,
  color: "#1f4fa0",
  props: [
    { key: "obstacle", label: "Object in front", type: "boolean", group: "env", default: false },
    { key: "distance", label: "Object distance", type: "slider", group: "env", default: 8, min: 1, max: 60, step: 1, unit: "cm" },
    { key: "range", label: "Detection range (trim pot)", type: "slider", group: "config", default: 15, min: 2, max: 30, step: 1, unit: "cm" },
  ],
  range: [3.3, 5],
  specs: { voltage: "3.3–5 V", current: "~20 mA", iface: "Digital (active LOW)", extra: [["Range", "2–30 cm adjustable"]] },
  active: (ctx) => !!ctx.prop<boolean>("obstacle") && Number(ctx.prop("distance")) <= Number(ctx.prop("range")),
  activeHigh: false,
  logOn: "obstacle detected",
  logOff: "path clear",
  draw: ({ part, vis, setProp }) => {
    const ob = !!part.props.obstacle;
    return (
      <g>
        <Toggle k="obstacle" on={ob} setProp={setProp}>
          <rect x={4} y={-2} width={32} height={30} fill="transparent" />
          <line x1={13} y1={22} x2={13} y2={34} stroke="#b8bcc2" strokeWidth={1.1} />
          <line x1={27} y1={22} x2={27} y2={34} stroke="#b8bcc2" strokeWidth={1.1} />
          <path d="M8 22 V12 A5 5 0 0 1 18 12 V22 Z" fill="#dfe9f5" opacity={0.9} stroke="#aab" strokeWidth={0.4} />
          <path d="M22 22 V12 A5 5 0 0 1 32 12 V22 Z" fill="#141414" />
          {vis.on && <path d="M13 6 L13 -6 M11 -3 l2 -3 l2 3" stroke="#e57373" strokeWidth={0.8} opacity={0.7} fill="none" />}
          {ob && <rect x={2} y={-14} width={36} height={6} rx={1.5} fill="#8d6e63" stroke="#5d4037" strokeWidth={0.5} />}
        </Toggle>
        <TrimPot x={20} y={46} />
        <SmdLed x={10} y={62} on={vis.on ? 1 : 0} color="#ff3b30" />
        <SmdLed x={30} y={62} on={vis.on && vis.act ? 1 : 0} color="#4caf50" />
        <Txt x={10} y={68} size={2.8}>PWR</Txt>
        <Txt x={30} y={68} size={2.8}>OBS</Txt>
      </g>
    );
  },
});

const hall = digital({
  type: "hall-sensor",
  name: "Hall Magnetic Sensor (KY-003)",
  description: "A3144 Hall-effect switch. Output goes LOW when the south pole of a magnet comes close (latches off when it's removed). The A3144 needs ≥ 4.5 V.",
  keywords: "hall magnet magnetic a3144 ky-003 reed",
  labels: ["S", "VCC", "GND"],
  outPin: "S",
  descs: { S: "Signal: LOW when a magnet is near (open-collector with 10 kΩ pull-up)", VCC: "4.5–24 V", GND: "Ground" },
  w: 40,
  h: 80,
  color: "#151515",
  props: [{ key: "magnet", label: "Magnet nearby", type: "boolean", group: "env", default: false }],
  range: [4.5, 24],
  lowHint: "The A3144 Hall switch is specified for 4.5–24 V; at 3.3 V it may not switch reliably.",
  specs: { voltage: "4.5–24 V", current: "~4 mA", iface: "Digital (active LOW)" },
  active: (ctx) => !!ctx.prop<boolean>("magnet"),
  activeHigh: false,
  logOn: "magnetic field detected",
  logOff: "no field",
  draw: ({ part, vis, setProp }) => {
    const mag = !!part.props.magnet;
    return (
      <g>
        <Toggle k="magnet" on={mag} setProp={setProp}>
          <rect x={4} y={-12} width={32} height={40} fill="transparent" />
          {mag && (
            <g>
              <rect x={6} y={-14} width={14} height={9} fill="#d32f2f" />
              <rect x={20} y={-14} width={14} height={9} fill="#1976d2" />
              <Txt x={13} y={-9.5} size={4}>N</Txt>
              <Txt x={27} y={-9.5} size={4}>S</Txt>
            </g>
          )}
          <path d="M13 8 H27 V18 Q20 22 13 18 Z" fill="#1b1b1b" stroke="#444" strokeWidth={0.4} />
          <Txt x={20} y={12} size={2.6} fill="#888">3144</Txt>
          {[15, 20, 25].map((x) => (
            <line key={x} x1={x} y1={19} x2={x} y2={30} stroke="#b8bcc2" strokeWidth={0.9} />
          ))}
        </Toggle>
        <SmdLed x={20} y={44} on={vis.on && vis.act ? 1 : 0} color="#ff3b30" />
        <Txt x={20} y={52} size={3.4}>KY-003</Txt>
      </g>
    );
  },
});

const touch = digital({
  type: "touch-ttp223",
  name: "Capacitive Touch Button (TTP223)",
  description: "TTP223 touch IC behind a copper pad. I/O goes HIGH while the pad is touched (default momentary, active-HIGH mode). Works through thin plastic or glass.",
  keywords: "touch capacitive ttp223 button pad",
  labels: ["I/O", "VCC", "GND"],
  outPin: "IO",
  descs: { IO: "Digital out: HIGH while touched", VCC: "2.0–5.5 V", GND: "Ground" },
  w: 40,
  h: 70,
  color: "#c62828",
  props: [{ key: "touch", label: "Touch the pad", type: "momentary", group: "env", default: false }],
  range: [2.0, 5.5],
  specs: { voltage: "2.0–5.5 V", current: "~3 µA idle", iface: "Digital (active HIGH)", extra: [["Response", "≈ 60 ms"]] },
  active: (ctx) => !!ctx.prop<boolean>("touch"),
  activeHigh: true,
  logOn: "pad touched",
  logOff: "released",
  draw: ({ part, vis, setProp }) => {
    const t = !!part.props.touch;
    return (
      <g>
        <Hold k="touch" on={t} setProp={setProp}>
          <circle cx={20} cy={22} r={15} fill="#d4a72c" stroke="#9c7a12" strokeWidth={0.8} />
          <circle cx={20} cy={22} r={11} fill="none" stroke="#9c7a12" strokeWidth={0.6} />
          <Txt x={20} y={22} size={4.2} fill="#5d4300">
            TOUCH
          </Txt>
          {t && <Txt x={20} y={24} size={12}>👆</Txt>}
        </Hold>
        <SmdLed x={32} y={44} on={vis.on && vis.act ? 1 : 0} color="#ff3b30" />
        <Chip x={8} y={40} w={10} h={6} />
      </g>
    );
  },
});

// ==================================================================== GPS
const gpsPins = pinsWithDesc(bottomPins(["VCC", "RX", "TX", "GND"], 30, 120), {
  VCC: "3.3–5 V (on-board regulator)",
  RX: "UART input (configuration via UBX) — connect to MCU TX",
  TX: "UART output, 9600 baud NMEA — connect to MCU RX (e.g. ESP32 RX2 / GPIO16)",
  GND: "Ground",
});

function nmea(body: string) {
  let x = 0;
  for (const ch of body) x ^= ch.charCodeAt(0);
  return `$${body}*${hex2(x)}\r\n`;
}
function nmeaLat(lat: number) {
  const a = Math.abs(lat);
  const d = Math.floor(a);
  return `${String(d).padStart(2, "0")}${((a - d) * 60).toFixed(5).padStart(8, "0")},${lat >= 0 ? "N" : "S"}`;
}
function nmeaLon(lon: number) {
  const a = Math.abs(lon);
  const d = Math.floor(a);
  return `${String(d).padStart(3, "0")}${((a - d) * 60).toFixed(5).padStart(8, "0")},${lon >= 0 ? "E" : "W"}`;
}

const SATS = [
  { prn: 2, el: 41, az: 128 },
  { prn: 5, el: 67, az: 305 },
  { prn: 7, el: 23, az: 52 },
  { prn: 9, el: 12, az: 196 },
  { prn: 13, el: 58, az: 84 },
  { prn: 15, el: 31, az: 260 },
  { prn: 18, el: 9, az: 331 },
  { prn: 20, el: 49, az: 12 },
  { prn: 25, el: 18, az: 144 },
  { prn: 29, el: 74, az: 221 },
  { prn: 30, el: 6, az: 98 },
];

const gps: PartDef = {
  type: "gps-neo6m",
  name: "GPS Module (u-blox NEO-6M)",
  category: "comms",
  description: "GPS receiver that streams NMEA sentences ($GPRMC, $GPGGA …) once per second over UART at 9600 baud. Needs a sky view; a cold start takes ~30 s before it gets a fix (blinking PPS LED = fix).",
  w: 90,
  h: 120,
  pins: gpsPins,
  props: [
    { key: "lat", label: "Latitude", type: "number", group: "env", default: 37.7749, min: -90, max: 90, step: 0.0001, unit: "°" },
    { key: "lon", label: "Longitude", type: "number", group: "env", default: -122.4194, min: -180, max: 180, step: 0.0001, unit: "°" },
    { key: "speed", label: "Ground speed", type: "slider", group: "env", default: 0, min: 0, max: 120, step: 0.5, unit: "km/h", hint: "Ignored while it rides in a running simulated vehicle (see below)." },
    { key: "heading", label: "Direction of travel", type: "slider", group: "env", default: 45, min: 0, max: 359, step: 1, unit: "°" },
    { key: "followVehicle", label: "Ride in the simulated vehicle", type: "boolean", group: "config", default: true, hint: "If a Vehicle part is on the workbench, speed and turns come from it and the position moves along the course." },
    { key: "sky", label: "Clear view of the sky", type: "boolean", group: "env", default: true },
    { key: "fixTime", label: "Time to first fix (cold start)", type: "slider", group: "config", default: 8, min: 1, max: 60, step: 1, unit: "s", hint: "A real NEO-6M needs ≈ 27–30 s" },
  ],
  specs: { voltage: "3.3–5 V", current: "≈ 45 mA", iface: "UART 9600 baud, NMEA 0183", extra: [["Accuracy", "≈ 2.5 m CEP"], ["Update", "1 Hz"]] },
  keywords: "gps gnss neo-6m ublox location nmea latitude longitude",
  render: ({ vis }) => (
    <g>
      <ModuleBase w={90} h={120} color="#1d4f9a" holes={false} />
      <Hole x={8} y={8} r={2.6} />
      <Hole x={82} y={8} r={2.6} />
      <Hole x={8} y={100} r={2.6} />
      <Hole x={82} y={100} r={2.6} />
      <rect x={15} y={6} width={60} height={60} rx={3} fill="#d9c9a3" stroke="#a8956a" strokeWidth={0.6} />
      <rect x={25} y={16} width={40} height={40} rx={1} fill="url(#steel)" stroke="#999" strokeWidth={0.4} />
      <circle cx={52} cy={30} r={2.4} fill="#c9a227" />
      <rect x={26} y={72} width={22} height={18} rx={1} fill="url(#steel)" stroke="#888" strokeWidth={0.4} />
      <Txt x={37} y={78} size={3.2} fill="#555">u-blox</Txt>
      <Txt x={37} y={84} size={3.2} fill="#555">NEO-6M</Txt>
      <circle cx={64} cy={80} r={7} fill="url(#steelH)" stroke="#777" strokeWidth={0.4} />
      <SmdLed x={64} y={95} on={vis.pps ? 1 : 0} color="#ff3b30" />
      <Txt x={64} y={101} size={3}>PPS</Txt>
      {vis.on && (
        <Txt x={45} y={61} size={3.6} fill="#3e2f10">
          {vis.fix ? `fix · ${vis.sats} sats` : "searching…"}
        </Txt>
      )}
      <BottomHeader pins={gpsPins} h={120} />
    </g>
  ),
  model: (ctx) => {
    let pw = { ok: false, v: 0, low: false };
    let upMs = 0;
    let nextBurst = 1000;
    let queue = "";
    let acc = 0;
    let ppsUntil = 0;
    let lastKey = "";
    let sats = 8;
    let curLat = NaN;
    let curLon = NaN;
    let curHdg = 0;
    const log = throttle(ctx, 950);
    /** speed + position: from a running simulated vehicle (dead reckoning along `heading`) or the props */
    const motion = () => {
      if (!Number.isFinite(curLat)) {
        curLat = Number(ctx.prop("lat"));
        curLon = Number(ctx.prop("lon"));
      }
      let kmh = Number(ctx.prop("speed"));
      let turned = 0;
      if (ctx.prop("followVehicle")) {
        const now = performance.now();
        for (const m of vehicleMotion.values())
          if (now - m.at < 1500) {
            kmh = m.speedKmh;
            turned = m.turned;
          }
      }
      curHdg = (Number(ctx.prop("heading")) + turned) % 360;
      const h = (curHdg * Math.PI) / 180;
      const d = kmh / 3.6; // metres in one 1 Hz epoch
      curLat += (d * Math.cos(h)) / 111320;
      curLon += (d * Math.sin(h)) / (111320 * Math.cos((curLat * Math.PI) / 180));
      return kmh;
    };
    const pushVis = (pps: boolean, fix: boolean) => {
      const k = `${pw.ok}|${pps}|${fix}|${sats}`;
      if (k === lastKey) return;
      lastKey = k;
      ctx.vis({ on: pw.ok, pps, fix, sats });
    };
    const burst = (fix: boolean) => {
      const d = new Date();
      const p2 = (n: number) => String(n).padStart(2, "0");
      const time = `${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}${p2(d.getUTCSeconds())}.00`;
      const date = `${p2(d.getUTCDate())}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCFullYear() % 100)}`;
      const haveTime = upMs > 2000;
      const t = haveTime ? time : "";
      const lines: string[] = [];
      if (fix) {
        const base = motion();
        const lat = curLat + gauss() * 0.000015;
        const lon = curLon + gauss() * 0.000015;
        const kmh = Math.max(0, base + (base > 0 ? gauss() * 0.3 : Math.abs(gauss()) * 0.05));
        const kn = kmh / 1.852;
        const course = kmh > 1 ? ((curHdg + gauss() * 1.5 + 360) % 360).toFixed(2) : "";
        sats = Math.max(6, Math.min(11, sats + (Math.random() < 0.15 ? (Math.random() < 0.5 ? -1 : 1) : 0)));
        const hdop = (0.85 + Math.random() * 0.35).toFixed(2);
        const alt = (16.4 + gauss() * 0.8).toFixed(1);
        const used = SATS.slice(0, sats).map((s) => String(s.prn).padStart(2, "0"));
        lines.push(nmea(`GPRMC,${t},A,${nmeaLat(lat)},${nmeaLon(lon)},${kn.toFixed(3)},${course},${date},,,A`));
        lines.push(nmea(`GPVTG,${course},T,,M,${kn.toFixed(3)},N,${kmh.toFixed(3)},K,A`));
        lines.push(nmea(`GPGGA,${t},${nmeaLat(lat)},${nmeaLon(lon)},1,${String(sats).padStart(2, "0")},${hdop},${alt},M,-25.6,M,,`));
        lines.push(nmea(`GPGSA,A,3,${[...used, ...Array(12 - used.length).fill("")].slice(0, 12).join(",")},${(Number(hdop) * 1.7).toFixed(2)},${hdop},${(Number(hdop) * 1.4).toFixed(2)}`));
        const vis = SATS.slice(0, 11);
        const pages = Math.ceil(vis.length / 4);
        for (let pg = 0; pg < pages; pg++) {
          const chunk = vis.slice(pg * 4, pg * 4 + 4).map((s) => `${p2(s.prn)},${p2(s.el)},${String(s.az).padStart(3, "0")},${SATS.indexOf(s) < sats ? Math.round(28 + s.el / 4 + Math.random() * 6) : ""}`);
          lines.push(nmea(`GPGSV,${pages},${pg + 1},${p2(vis.length)},${chunk.join(",")}`));
        }
        lines.push(nmea(`GPGLL,${nmeaLat(lat)},${nmeaLon(lon)},${t},A,A`));
      } else {
        const inView = Math.min(11, Math.floor(upMs / 1500));
        lines.push(nmea(`GPRMC,${t},V,,,,,,,${haveTime ? date : ""},,,N`));
        lines.push(nmea(`GPVTG,,,,,,,,,N`));
        lines.push(nmea(`GPGGA,${t},,,,,0,00,99.99,,,,,,`));
        lines.push(nmea(`GPGSA,A,1,,,,,,,,,,,,,99.99,99.99,99.99`));
        if (inView > 0) {
          const vis = SATS.slice(0, inView);
          const pages = Math.ceil(vis.length / 4);
          for (let pg = 0; pg < pages; pg++) {
            const chunk = vis.slice(pg * 4, pg * 4 + 4).map((s) => `${p2(s.prn)},${p2(s.el)},${String(s.az).padStart(3, "0")},${Math.random() < 0.5 ? Math.round(12 + Math.random() * 12) : ""}`);
            lines.push(nmea(`GPGSV,${pages},${pg + 1},${p2(vis.length)},${chunk.join(",")}`));
          }
        } else lines.push(nmea(`GPGSV,1,1,00`));
        lines.push(nmea(`GPGLL,,,,,${t},V,N`));
      }
      const text = lines.join("");
      queue += text;
      log("burst", `▶ ${lines[fix ? 2 : 0].trim()}  (+${lines.length - 1} more · ${text.length} B @9600 baud)`, "tx");
    };
    return {
      start() {
        upMs = 0;
        nextBurst = 1000;
        queue = "";
        acc = 0;
        lastKey = "";
        sats = 8;
        curLat = NaN;
        curLon = NaN;
      },
      drive(pin) {
        if (pin !== "TX" || !pw.ok) return null;
        return sensorOut(3.3, 330, "GPS TX");
      },
      onChange() {
        const was = pw.ok;
        pw = power(ctx, [2.7, 6]);
        if (pw.ok && !was) {
          upMs = 0;
          nextBurst = 1000;
          queue = "";
          if (ctx.running()) ctx.log(`Powered · cold start, searching for satellites (TTFF ≈ ${ctx.prop<number>("fixTime")} s)`, "evt");
        }
        pushVis(false, false);
      },
      tick(dt: number) {
        if (!pw.ok) return;
        upMs += dt;
        const fix = !!ctx.prop<boolean>("sky") && upMs >= Number(ctx.prop("fixTime")) * 1000;
        if (upMs >= nextBurst) {
          nextBurst += 1000;
          burst(fix);
          if (fix) ppsUntil = upMs + 100;
        }
        if (queue) {
          acc += (dt / 1000) * 960;
          const n = Math.floor(acc);
          if (n > 0) {
            acc -= n;
            const chunk = queue.slice(0, n);
            queue = queue.slice(n);
            ctx.uartSend("TX", chunk, 9600);
          }
        } else acc = 0;
        pushVis(fix && upMs < ppsUntil, fix);
      },
    };
  },
};

export const sensors: PartDef[] = [pir, hcsr04, dhtDef(22), dhtDef(11), ds18b20, mpu6050, bmp280, ldr, mq2, sound, flame, rain, soil, irObstacle, hall, touch, gps];

void Smd;

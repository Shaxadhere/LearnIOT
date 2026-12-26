import type { ReactNode } from "react";
import type { PartDef, PinDef } from "@/lib/types";
import { Txt } from "./svg";

// ---------------------------------------------------------------- Resistor
const BAND = ["#111", "#7b3f00", "#e53935", "#fb8c00", "#fdd835", "#43a047", "#1e88e5", "#8e24aa", "#9e9e9e", "#fafafa"];
function bands(ohms: number) {
  if (ohms < 10) return [BAND[0], BAND[Math.round(ohms)], BAND[0]];
  const exp = Math.floor(Math.log10(ohms)) - 1;
  const sig = Math.round(ohms / Math.pow(10, exp));
  const d1 = Math.floor(sig / 10) % 10;
  const d2 = sig % 10;
  return [BAND[d1], BAND[d2], BAND[Math.max(0, Math.min(9, exp))]];
}
export const fmtOhms = (o: number) => (o >= 1e6 ? `${+(o / 1e6).toFixed(2)} MΩ` : o >= 1000 ? `${+(o / 1000).toFixed(2)} kΩ` : `${o} Ω`);

const resistor: PartDef = {
  type: "resistor",
  name: "Resistor",
  category: "prototyping",
  description: "Limits current and builds voltage dividers / pull-ups. Color bands show the value. 220 Ω for LEDs, 10 kΩ for pull-ups, 4.7 kΩ for 1-Wire / I²C.",
  w: 40,
  h: 0,
  pad: { t: 6, b: 6 },
  pins: [
    { id: "1", label: "1", x: 0, y: 0, kind: "passive" },
    { id: "2", label: "2", x: 40, y: 0, kind: "passive" },
  ],
  props: [
    {
      key: "ohms",
      label: "Resistance",
      type: "select",
      group: "config",
      default: 220,
      options: [10, 100, 220, 330, 470, 1000, 2200, 4700, 6800, 10000, 22000, 47000, 100000, 1000000].map((v) => ({ value: v, label: fmtOhms(v) })),
    },
  ],
  specs: { extra: [["Power", "¼ W"], ["Tolerance", "±5 % (gold band)"]] },
  keywords: "resistor ohm pullup pull-up divider",
  render: ({ part }) => {
    const ohms = Number(part.props.ohms) || 220;
    const b = bands(ohms);
    return (
      <g>
        <line x1={0} y1={0} x2={40} y2={0} stroke="#b8bcc2" strokeWidth={1.3} />
        <path d="M9 -3.6 Q9 -4.6 11 -4.6 H14 Q15 -3.6 16 -3.6 H24 Q25 -3.6 26 -4.6 H29 Q31 -4.6 31 -3.6 V3.6 Q31 4.6 29 4.6 H26 Q25 3.6 24 3.6 H16 Q15 3.6 14 4.6 H11 Q9 4.6 9 3.6 Z" fill="#d9c49a" stroke="#a89060" strokeWidth={0.4} />
        <rect x={12} y={-4.4} width={1.8} height={8.8} fill={b[0]} />
        <rect x={16.5} y={-3.6} width={1.8} height={7.2} fill={b[1]} />
        <rect x={20.5} y={-3.6} width={1.8} height={7.2} fill={b[2]} />
        <rect x={27} y={-4.4} width={1.8} height={8.8} fill="#c9a227" />
        <Txt x={20} y={-8} size={4} fill="#222" weight={700}>
          {fmtOhms(ohms)}
        </Txt>
      </g>
    );
  },
  model: (ctx) => ({
    resistors: () => [["1", "2", Number(ctx.prop("ohms")) || 220]],
  }),
};

// --------------------------------------------------------------- Breadboard
const COLS = 30;
const X0 = 20;
const rowsTop = ["a", "b", "c", "d", "e"];
const rowsBot = ["f", "g", "h", "i", "j"];
const RAIL_Y = { tn: 10, tp: 20, bp: 200, bn: 210 };
const ROW_Y: Record<string, number> = { a: 50, b: 60, c: 70, d: 80, e: 90, f: 130, g: 140, h: 150, i: 160, j: 170 };
const railXs: number[] = [];
for (let g = 0; g < 5; g++) for (let i = 0; i < 5; i++) railXs.push(40 + g * 60 + i * 10);

const bbPins: PinDef[] = [];
const bbInternal: string[][] = [];
for (let c = 1; c <= COLS; c++) {
  const x = X0 + (c - 1) * 10;
  for (const r of [...rowsTop, ...rowsBot]) bbPins.push({ id: `${r}${c}`, label: `${r}${c}`, x, y: ROW_Y[r], kind: "passive", desc: `Row ${r.toUpperCase()}, column ${c}` });
  bbInternal.push(rowsTop.map((r) => `${r}${c}`));
  bbInternal.push(rowsBot.map((r) => `${r}${c}`));
}
for (const [rail, y] of Object.entries(RAIL_Y)) {
  const ids = railXs.map((x, i) => `${rail}${i + 1}`);
  railXs.forEach((x, i) =>
    bbPins.push({ id: ids[i], label: rail.endsWith("p") ? "+" : "−", x, y, kind: "passive", desc: rail.endsWith("p") ? "Power rail (+) — all holes on this line are connected" : "Ground rail (−) — all holes on this line are connected" }),
  );
  bbInternal.push(ids);
}

const breadboard: PartDef = {
  type: "breadboard-half",
  name: "Breadboard (400 pts)",
  category: "prototyping",
  description: "Solderless breadboard. Each 5-hole column (a–e, f–j) is connected inside; the long red/blue rails run along the edges. Drop parts on it and their legs connect automatically.",
  w: 330,
  h: 220,
  layer: 0,
  pins: bbPins,
  internal: bbInternal,
  keywords: "breadboard protoboard solderless",
  render: () => {
    const holes: ReactNode[] = [];
    for (const p of bbPins) holes.push(<rect key={p.id} x={p.x - 1.7} y={p.y - 1.7} width={3.4} height={3.4} rx={0.5} fill="#3b3b3b" />);
    return (
      <g>
        <rect x={0} y={0} width={330} height={220} rx={4} fill="#f3f1ea" stroke="#cfccc2" strokeWidth={0.8} />
        <rect x={6} y={104} width={318} height={12} rx={2} fill="#e3e0d6" />
        <line x1={30} y1={4} x2={300} y2={4} stroke="#1e88e5" strokeWidth={0.8} />
        <line x1={30} y1={26} x2={300} y2={26} stroke="#e53935" strokeWidth={0.8} />
        <line x1={30} y1={194} x2={300} y2={194} stroke="#e53935" strokeWidth={0.8} />
        <line x1={30} y1={216} x2={300} y2={216} stroke="#1e88e5" strokeWidth={0.8} />
        <Txt x={22} y={10} size={6} fill="#1e88e5">−</Txt>
        <Txt x={22} y={20} size={6} fill="#e53935">+</Txt>
        <Txt x={22} y={200} size={6} fill="#e53935">+</Txt>
        <Txt x={22} y={210} size={6} fill="#1e88e5">−</Txt>
        {[...rowsTop, ...rowsBot].map((r) => (
          <Txt key={r} x={10} y={ROW_Y[r]} size={4.5} fill="#8a877e">
            {r}
          </Txt>
        ))}
        {Array.from({ length: COLS }, (_, i) =>
          (i + 1) % 5 === 0 || i === 0 ? (
            <g key={i}>
              <Txt x={X0 + i * 10} y={40} size={3.6} fill="#8a877e">
                {i + 1}
              </Txt>
              <Txt x={X0 + i * 10} y={180} size={3.6} fill="#8a877e">
                {i + 1}
              </Txt>
            </g>
          ) : null,
        )}
        {holes}
      </g>
    );
  },
};

export const passive: PartDef[] = [resistor, breadboard];

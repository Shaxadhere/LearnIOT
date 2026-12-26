import type { ReactNode } from "react";
import type { PinDef, PinKind } from "@/lib/types";

export const FONT = "ui-monospace, SFMono-Regular, Menlo, monospace";

export function Txt({
  x,
  y,
  children,
  size = 5,
  fill = "#f5f5f5",
  anchor = "middle",
  rot,
  weight = 600,
  opacity = 1,
  family = FONT,
}: {
  x: number;
  y: number;
  children: ReactNode;
  size?: number;
  fill?: string;
  anchor?: "start" | "middle" | "end";
  rot?: number;
  weight?: number;
  opacity?: number;
  family?: string;
}) {
  return (
    <text
      x={x}
      y={y}
      fontSize={size}
      fill={fill}
      textAnchor={anchor}
      fontFamily={family}
      fontWeight={weight}
      dominantBaseline="central"
      opacity={opacity}
      transform={rot ? `rotate(${rot} ${x} ${y})` : undefined}
      style={{ pointerEvents: "none", userSelect: "none" }}
    >
      {children}
    </text>
  );
}

export function Pcb({ w, h, color, r = 3, x = 0, y = 0, stroke }: { w: number; h: number; color: string; r?: number; x?: number; y?: number; stroke?: string }) {
  return (
    <g>
      <rect x={x + 0.8} y={y + 1.6} width={w} height={h} rx={r} fill="#000" opacity={0.25} />
      <rect x={x} y={y} width={w} height={h} rx={r} fill={color} stroke={stroke ?? "rgba(0,0,0,0.35)"} strokeWidth={0.6} />
      <rect x={x + 0.6} y={y + 0.6} width={w - 1.2} height={h - 1.2} rx={r} fill="url(#pcbSheen)" />
    </g>
  );
}

export function Hole({ x, y, r = 3.2 }: { x: number; y: number; r?: number }) {
  return (
    <g>
      <circle cx={x} cy={y} r={r + 1.4} fill="#c9a227" opacity={0.9} />
      <circle cx={x} cy={y} r={r} fill="#2b2b2b" />
    </g>
  );
}

/** A gold header pin seen from above */
export function PinPad({ x, y, size = 4 }: { x: number; y: number; size?: number }) {
  return (
    <g>
      <rect x={x - size / 2} y={y - size / 2} width={size} height={size} fill="url(#gold)" rx={0.4} />
      <rect x={x - size / 4} y={y - size / 4} width={size / 2} height={size / 2} fill="#8a6d10" opacity={0.5} />
    </g>
  );
}

/** Black plastic header strip */
export function HeaderStrip({ x, y, w, h }: { x: number; y: number; w: number; h: number }) {
  return <rect x={x} y={y} width={w} height={h} fill="#1b1b1b" rx={0.8} stroke="#000" strokeWidth={0.4} />;
}

/** Male header pins sticking out from a module edge (pointing down) */
export function Legs({ xs, y, len = 10 }: { xs: number[]; y: number; len?: number }) {
  return (
    <g>
      <rect x={Math.min(...xs) - 5} y={y - len - 1} width={Math.max(...xs) - Math.min(...xs) + 10} height={5} fill="#1b1b1b" rx={0.8} />
      {xs.map((x) => (
        <rect key={x} x={x - 1.2} y={y - len + 2} width={2.4} height={len - 1} fill="url(#goldV)" />
      ))}
    </g>
  );
}

export function Smd({ x, y, w = 4, h = 2, color = "#3a2a1a", cap = "#d0c8b8" }: { x: number; y: number; w?: number; h?: number; color?: string; cap?: string }) {
  return (
    <g>
      <rect x={x - w / 2} y={y - h / 2} width={w} height={h} fill={color} />
      <rect x={x - w / 2} y={y - h / 2} width={w * 0.22} height={h} fill={cap} />
      <rect x={x + w / 2 - w * 0.22} y={y - h / 2} width={w * 0.22} height={h} fill={cap} />
    </g>
  );
}

export function Chip({ x, y, w, h, label, pins = 0, vertical = false, color = "#1c1c1c" }: { x: number; y: number; w: number; h: number; label?: string; pins?: number; vertical?: boolean; color?: string }) {
  const legs: ReactNode[] = [];
  for (let i = 0; i < pins; i++) {
    const t = (i + 0.5) / pins;
    if (!vertical) {
      legs.push(<rect key={`a${i}`} x={x + t * w - 0.6} y={y - 1.4} width={1.2} height={1.6} fill="#c8c8c8" />);
      legs.push(<rect key={`b${i}`} x={x + t * w - 0.6} y={y + h - 0.2} width={1.2} height={1.6} fill="#c8c8c8" />);
    } else {
      legs.push(<rect key={`a${i}`} x={x - 1.4} y={y + t * h - 0.6} width={1.6} height={1.2} fill="#c8c8c8" />);
      legs.push(<rect key={`b${i}`} x={x + w - 0.2} y={y + t * h - 0.6} width={1.6} height={1.2} fill="#c8c8c8" />);
    }
  }
  return (
    <g>
      {legs}
      <rect x={x} y={y} width={w} height={h} fill={color} rx={0.6} />
      <circle cx={x + 2} cy={y + 2} r={0.8} fill="#444" />
      {label && (
        <Txt x={x + w / 2} y={y + h / 2} size={Math.min(3.2, (w / label.length) * 1.5)} fill="#9a9a9a" weight={500}>
          {label}
        </Txt>
      )}
    </g>
  );
}

/** Tiny SMD LED with glow */
export function SmdLed({ x, y, on, color, w = 4, h = 2.4 }: { x: number; y: number; on: number | boolean; color: string; w?: number; h?: number }) {
  const b = typeof on === "boolean" ? (on ? 1 : 0) : Math.max(0, Math.min(1, on));
  return (
    <g>
      {b > 0.02 && <circle cx={x} cy={y} r={7 * Math.sqrt(b) + 2} fill={color} opacity={0.45 * b} filter="url(#glow)" />}
      <rect x={x - w / 2} y={y - h / 2} width={w} height={h} rx={0.4} fill={b > 0.02 ? color : "#e8e2d0"} opacity={b > 0.02 ? 0.6 + 0.4 * b : 0.9} stroke="#999" strokeWidth={0.2} />
    </g>
  );
}

export function Button({ x, y, s = 9, cap = "#2d2d2d" }: { x: number; y: number; s?: number; cap?: string }) {
  return (
    <g>
      <rect x={x - s / 2} y={y - s / 2} width={s} height={s} fill="#cfcfcf" rx={0.8} stroke="#888" strokeWidth={0.3} />
      <circle cx={x} cy={y} r={s * 0.3} fill={cap} />
    </g>
  );
}

export function UsbMicro({ x, y, w = 22, h = 18 }: { x: number; y: number; w?: number; h?: number }) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} fill="url(#steel)" rx={1.2} stroke="#777" strokeWidth={0.4} />
      <rect x={x + 3} y={y + h * 0.35} width={w - 6} height={h * 0.3} fill="#555" rx={0.6} />
    </g>
  );
}

export function autoKind(label: string): PinKind {
  const l = label.toUpperCase();
  if (/^(GND|G|-|VSS|AGND|GND\d*)$/.test(l) || l.startsWith("GND")) return "gnd";
  if (/^(VCC|VDD|5V|3V3|3\.3V|\+|\+5V|VIN|V\+|VBUS|VSYS|12V|\+12V)$/.test(l)) return "power";
  return "io";
}

/** Pins along the bottom edge of a module, at y = h */
export function bottomPins(labels: string[], x0: number, h: number, step = 10, descs: Record<string, string> = {}): PinDef[] {
  return labels.map((l, i) => ({ id: l, label: l, x: x0 + i * step, y: h, kind: autoKind(l), desc: descs[l] }));
}

/** Header legs + silkscreen labels for bottom pins */
export function BottomHeader({ pins, h, labelColor = "#fff", labelY }: { pins: PinDef[]; h: number; labelColor?: string; labelY?: number }) {
  return (
    <g>
      <Legs xs={pins.map((p) => p.x)} y={h} />
      {pins.map((p) => (
        <Txt key={p.id} x={p.x} y={labelY ?? h - 16} size={3.8} fill={labelColor} rot={pins.length > 3 && p.label.length > 3 ? -90 : 0}>
          {p.label}
        </Txt>
      ))}
    </g>
  );
}

export function GlobalDefs() {
  return (
    <defs>
      <linearGradient id="gold" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#f6e27a" />
        <stop offset="0.5" stopColor="#d4a72c" />
        <stop offset="1" stopColor="#9c7a12" />
      </linearGradient>
      <linearGradient id="goldV" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#a8861c" />
        <stop offset="0.5" stopColor="#f2d675" />
        <stop offset="1" stopColor="#a8861c" />
      </linearGradient>
      <linearGradient id="steel" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#f0f0f0" />
        <stop offset="0.5" stopColor="#b9bcc0" />
        <stop offset="1" stopColor="#8d9095" />
      </linearGradient>
      <linearGradient id="steelH" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#9a9da2" />
        <stop offset="0.5" stopColor="#eceef0" />
        <stop offset="1" stopColor="#9a9da2" />
      </linearGradient>
      <linearGradient id="pcbSheen" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#fff" stopOpacity={0.12} />
        <stop offset="0.5" stopColor="#fff" stopOpacity={0} />
        <stop offset="1" stopColor="#000" stopOpacity={0.12} />
      </linearGradient>
      <radialGradient id="domeWhite" cx="0.35" cy="0.3" r="0.8">
        <stop offset="0" stopColor="#ffffff" />
        <stop offset="0.6" stopColor="#ecebe6" />
        <stop offset="1" stopColor="#bdbcb4" />
      </radialGradient>
      <radialGradient id="shine" cx="0.3" cy="0.25" r="0.5">
        <stop offset="0" stopColor="#fff" stopOpacity={0.85} />
        <stop offset="1" stopColor="#fff" stopOpacity={0} />
      </radialGradient>
      <filter id="glow" x="-100%" y="-100%" width="300%" height="300%">
        <feGaussianBlur stdDeviation="3" />
      </filter>
      <filter id="glowBig" x="-150%" y="-150%" width="400%" height="400%">
        <feGaussianBlur stdDeviation="8" />
      </filter>
      <filter id="softShadow" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="1" dy="2" stdDeviation="1.5" floodOpacity="0.35" />
      </filter>
    </defs>
  );
}

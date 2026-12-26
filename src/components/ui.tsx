"use client";
import type { ButtonHTMLAttributes, ReactNode } from "react";

type Side = "top" | "bottom" | "left" | "right";

const POS: Record<Side, string> = {
  bottom: "left-1/2 top-full mt-2 -translate-x-1/2",
  top: "left-1/2 bottom-full mb-2 -translate-x-1/2",
  right: "left-full top-1/2 ml-2 -translate-y-1/2",
  left: "right-full top-1/2 mr-2 -translate-y-1/2",
};

/** Small styled tooltip that appears on hover / keyboard focus */
export function Tip({ label, side = "bottom", shortcut, children, className = "" }: { label: string; side?: Side; shortcut?: string; children: ReactNode; className?: string }) {
  return (
    <span className={`group/tip relative inline-flex ${className}`}>
      {children}
      <span
        role="tooltip"
        className={`pointer-events-none absolute z-50 whitespace-nowrap rounded-md border border-white/10 bg-zinc-950/95 px-2 py-1 text-[11px] font-medium text-zinc-100 opacity-0 shadow-xl transition-opacity delay-150 duration-100 group-hover/tip:opacity-100 group-focus-within/tip:opacity-100 ${POS[side]}`}
      >
        {label}
        {shortcut && <kbd className="ml-1.5 rounded bg-white/10 px-1 font-mono text-[10px] text-zinc-300">{shortcut}</kbd>}
      </span>
    </span>
  );
}

/** Square icon button with a tooltip */
export function IconButton({
  label,
  side = "bottom",
  shortcut,
  active,
  className = "",
  children,
  ...rest
}: { label: string; side?: Side; shortcut?: string; active?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <Tip label={label} side={side} shortcut={shortcut}>
      <button
        aria-label={label}
        className={`flex h-8 min-w-8 items-center justify-center rounded-md px-1.5 text-[15px] leading-none transition disabled:opacity-30 ${active ? "bg-white/10 text-white" : "text-zinc-300 hover:bg-white/[0.07] hover:text-white"} ${className}`}
        {...rest}
      >
        {children}
      </button>
    </Tip>
  );
}

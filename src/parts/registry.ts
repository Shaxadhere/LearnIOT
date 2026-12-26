import type { PartDef } from "@/lib/types";

const defs = new Map<string, PartDef>();

export function register(list: PartDef[]) {
  for (const d of list) defs.set(d.type, d);
}

export function getDef(type: string): PartDef | undefined {
  return defs.get(type);
}

export function allDefs(): PartDef[] {
  return [...defs.values()];
}

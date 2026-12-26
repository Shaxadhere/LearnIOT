/** Arduino Print / C printf formatting helpers */

export function printValue(v: unknown, arg?: number): string {
  if (typeof v === "boolean") return v ? "1" : "0";
  if (typeof v === "number") {
    if (Number.isNaN(v)) return "nan";
    if (!Number.isFinite(v)) return "inf";
    if (arg !== undefined && arg !== null) {
      if (arg === 16) return (v >>> 0).toString(16).toUpperCase();
      if (arg === 2) return (v >>> 0).toString(2);
      if (arg === 8) return (v >>> 0).toString(8);
      if (arg === 10) return String(Math.trunc(v));
      // decimals
      return v.toFixed(Math.max(0, Math.min(20, arg)));
    }
    if (Number.isInteger(v)) return String(v);
    return v.toFixed(2);
  }
  if (v === null || v === undefined) return "";
  if (typeof v === "object" && v && "toString" in v) {
    const s = String(v);
    return s === "[object Object]" ? "" : s;
  }
  return String(v);
}

export function cprintf(fmt: string, args: unknown[]): string {
  let ai = 0;
  return String(fmt).replace(/%([-+ 0#]*)(\d+|\*)?(?:\.(\d+|\*))?(hh|h|ll|l|L|z|j|t)?([diouxXeEfFgGcsp%])/g, (_m, flags: string, width: string, prec: string, _len, conv: string) => {
    if (conv === "%") return "%";
    if (width === "*") width = String(args[ai++]);
    if (prec === "*") prec = String(args[ai++]);
    const a = args[ai++];
    let s: string;
    const p = prec !== undefined ? Number(prec) : undefined;
    switch (conv) {
      case "d":
      case "i":
        s = String(Math.trunc(Number(a) || 0));
        break;
      case "u":
        s = String(Math.trunc(Number(a) || 0) >>> 0);
        break;
      case "o":
        s = (Math.trunc(Number(a) || 0) >>> 0).toString(8);
        break;
      case "x":
        s = (Math.trunc(Number(a) || 0) >>> 0).toString(16);
        break;
      case "X":
        s = (Math.trunc(Number(a) || 0) >>> 0).toString(16).toUpperCase();
        break;
      case "f":
      case "F":
        s = (Number(a) || 0).toFixed(p ?? 6);
        break;
      case "e":
      case "E":
        s = (Number(a) || 0).toExponential(p ?? 6);
        if (conv === "E") s = s.toUpperCase();
        break;
      case "g":
      case "G":
        s = String(Number((Number(a) || 0).toPrecision(p ?? 6)));
        break;
      case "c":
        s = typeof a === "number" ? String.fromCharCode(a) : String(a ?? "").charAt(0);
        break;
      case "s":
        s = String(a ?? "(null)");
        if (p !== undefined) s = s.slice(0, p);
        break;
      case "p":
        s = "0x3ffb2a40";
        break;
      default:
        s = "";
    }
    if (flags?.includes("+") && /^[0-9]/.test(s) && "dif".includes(conv)) s = "+" + s;
    const w = width ? Number(width) : 0;
    if (s.length < w) {
      if (flags?.includes("-")) s = s.padEnd(w);
      else if (flags?.includes("0") && /[dioxXuf]/i.test(conv)) {
        const neg = s.startsWith("-");
        s = (neg ? "-" : "") + s.replace("-", "").padStart(w - (neg ? 1 : 0), "0");
      } else s = s.padStart(w);
    }
    return s;
  });
}

const GARBAGE = "�⸮␀ÿþ¿ÀÆÐøæß§¶¤þý¬½¼¾±";

/** What a UART receiver sees when the baud rate is wrong */
export function garble(text: string, ratio: number): string {
  if (Math.abs(ratio - 1) < 0.03) return text;
  let out = "";
  let seed = 7;
  const n = Math.max(1, Math.round(text.length * Math.min(1.5, ratio)));
  for (let i = 0; i < n; i++) {
    const c = text.charCodeAt(Math.min(text.length - 1, Math.floor(i / ratio))) || 0;
    seed = (seed * 31 + c + i) % 997;
    if (c === 10 && seed % 3 === 0) out += "\n";
    else out += GARBAGE[seed % GARBAGE.length];
  }
  return out;
}

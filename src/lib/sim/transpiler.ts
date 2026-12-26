/**
 * Arduino C/C++ (subset) → JavaScript transpiler.
 *
 * Every transform preserves line numbers so compile/runtime errors map back to the sketch.
 * Supported: #define/#ifdef, global & local variables with C integer semantics (16-bit int on AVR),
 * arrays, enums, simple structs, functions, casts, String helpers, library objects (Servo, DHT, …).
 * User functions become async so delay() can pause without freezing the browser.
 */
import { parse } from "acorn";

export interface CompileMsg {
  line: number;
  col: number;
  message: string;
}

export interface TranspileOptions {
  defines: string[];
  intBits: 16 | 32;
  classes: string[];
  apiNames: Set<string>;
}

export interface TranspileResult {
  js: string;
  errors: CompileMsg[];
  warnings: CompileMsg[];
  funcs: string[];
}

const SCALAR_TYPES = [
  "unsigned long long",
  "long long",
  "unsigned long int",
  "unsigned long",
  "long int",
  "unsigned int",
  "unsigned short",
  "unsigned char",
  "signed char",
  "short int",
  "unsigned",
  "signed",
  "long double",
  "long",
  "int",
  "short",
  "byte",
  "word",
  "size_t",
  "uint8_t",
  "int8_t",
  "uint16_t",
  "int16_t",
  "uint32_t",
  "int32_t",
  "uint64_t",
  "int64_t",
  "float",
  "double",
  "bool",
  "boolean",
  "char",
  "String",
  "void",
  "auto",
];

function intWrapper(type: string, intBits: 16 | 32): string | null {
  const t = type.replace(/\s+/g, " ");
  switch (t) {
    case "int":
    case "short":
    case "short int":
    case "signed":
      return t.startsWith("short") ? "__i16" : intBits === 16 ? "__i16" : "__i32";
    case "unsigned int":
    case "unsigned":
      return intBits === 16 ? "__u16" : "__u32";
    case "unsigned short":
    case "word":
    case "uint16_t":
      return "__u16";
    case "int16_t":
      return "__i16";
    case "long":
    case "long int":
    case "int32_t":
      return "__i32";
    case "unsigned long":
    case "unsigned long int":
    case "uint32_t":
    case "size_t":
      return "__u32";
    case "byte":
    case "uint8_t":
    case "unsigned char":
      return "__u8";
    case "int8_t":
    case "signed char":
      return "__i8";
    case "long long":
    case "unsigned long long":
    case "int64_t":
    case "uint64_t":
      return "Math.trunc";
    default:
      return null;
  }
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Split on a separator at bracket depth 0 */
function splitTop(s: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) depth--;
    if (ch === sep && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

/** Find end index (exclusive) of an expression starting at i: stops at ; , or unmatched ) ] } at depth 0 */
function scanExpr(t: string, i: number, stopAtComma = true): number {
  let depth = 0;
  for (; i < t.length; i++) {
    const c = t[i];
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) {
      if (depth === 0) return i;
      depth--;
    } else if (depth === 0 && (c === ";" || (stopAtComma && c === ","))) return i;
  }
  return i;
}

function matchForward(t: string, open: number): number {
  const o = t[open];
  const c = o === "(" ? ")" : o === "[" ? "]" : "}";
  let d = 0;
  for (let i = open; i < t.length; i++) {
    if (t[i] === o) d++;
    else if (t[i] === c) {
      d--;
      if (d === 0) return i;
    }
  }
  return -1;
}

function matchBackward(t: string, close: number): number {
  const c = t[close];
  const o = c === ")" ? "(" : c === "]" ? "[" : "{";
  let d = 0;
  for (let i = close; i >= 0; i--) {
    if (t[i] === c) d++;
    else if (t[i] === o) {
      d--;
      if (d === 0) return i;
    }
  }
  return -1;
}

const nl = (s: string) => "\n".repeat((s.match(/\n/g) || []).length);

// ------------------------------------------------------------------ masking
function mask(src: string) {
  const lits: string[] = [];
  let out = "";
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === "/" && n === "/") {
      while (i < src.length && src[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && n === "*") {
      i += 2;
      out += " ";
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) {
        if (src[i] === "\n") out += "\n";
        i++;
      }
      i += 2;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c && src[j] !== "\n") {
        if (src[j] === "\\") j++;
        j++;
      }
      const lit = src.slice(i, j + 1);
      out += c === '"' ? `__S${lits.length}__` : `__C${lits.length}__`;
      lits.push(lit);
      i = j + 1;
      continue;
    }
    out += c;
    i++;
  }
  return { text: out, lits };
}

function unmask(t: string, lits: string[]) {
  return t.replace(/__([SC])(\d+)__/g, (_, k, i) => {
    const lit = lits[Number(i)];
    if (k === "C") {
      // C char literal → 1-char JS string
      return lit;
    }
    return lit;
  });
}

// ------------------------------------------------------------- preprocessor
function preprocess(text: string, defines: Set<string>, macros: Map<string, string>, intMacros: Set<string> = new Set()) {
  const lines = text.split("\n");
  const stack: { active: boolean; taken: boolean }[] = [];
  const isActive = () => stack.every((s) => s.active);
  const evalCond = (expr: string): boolean => {
    let e = expr.replace(/defined\s*\(\s*(\w+)\s*\)|defined\s+(\w+)/g, (_, a, b) => (defines.has(a || b) ? "1" : "0"));
    e = e.replace(/\b[A-Za-z_]\w*\b/g, (id) => {
      if (macros.has(id)) return macros.get(id) || "1";
      return defines.has(id) ? "1" : "0";
    });
    if (!/^[\d\s()!&|<>=+\-*/%xXa-fA-F.]*$/.test(e)) return false;
    try {
      return !!new Function(`return (${e});`)();
    } catch {
      return false;
    }
  };
  return lines
    .map((line) => {
      const m = line.match(/^\s*#\s*(\w+)\s*(.*)$/);
      if (!m) return isActive() ? line : "";
      const dir = m[1];
      const rest = m[2].trim();
      switch (dir) {
        case "ifdef": {
          const a = isActive() && defines.has(rest);
          stack.push({ active: a, taken: a });
          return "";
        }
        case "ifndef": {
          const a = isActive() && !defines.has(rest);
          stack.push({ active: a, taken: a });
          return "";
        }
        case "if": {
          const a = isActive() && evalCond(rest);
          stack.push({ active: a, taken: a });
          return "";
        }
        case "elif": {
          const top = stack[stack.length - 1];
          if (!top) return "";
          const parentActive = stack.slice(0, -1).every((s) => s.active);
          if (top.taken) top.active = false;
          else {
            top.active = parentActive && evalCond(rest);
            top.taken = top.active;
          }
          return "";
        }
        case "else": {
          const top = stack[stack.length - 1];
          if (!top) return "";
          const parentActive = stack.slice(0, -1).every((s) => s.active);
          top.active = parentActive && !top.taken;
          top.taken = true;
          return "";
        }
        case "endif":
          stack.pop();
          return "";
        case "define": {
          if (!isActive()) return "";
          const dm = rest.match(/^(\w+)(\(([^)]*)\))?\s*(.*)$/);
          if (!dm) return "";
          const name = dm[1];
          const params = dm[3];
          const body = dm[4].trim();
          defines.add(name);
          if (dm[2] !== undefined) return `const ${name} = (${params}) => (${body});`;
          macros.set(name, body);
          if (/^-?(0x[0-9a-fA-F]+|0b[01]+|\d+)[uUlL]*$/.test(body) || /^\d+\s*[*+-]\s*\d+$/.test(body)) intMacros.add(name);
          if (!body) return "";
          return `const ${name} = ${body};`;
        }
        default:
          return "";
      }
    })
    .join("\n");
}

// ------------------------------------------------------------------- main
export function transpile(src: string, opts: TranspileOptions): TranspileResult {
  const errors: CompileMsg[] = [];
  const warnings: CompileMsg[] = [];
  const { text: masked, lits } = mask(src.replace(/\r\n?/g, "\n"));
  const defines = new Set(opts.defines);
  const macros = new Map<string, string>();
  const intNames = new Set<string>();
  const floatNames = new Set<string>();
  const intFuncs = new Set<string>();
  let t = preprocess(masked, defines, macros, intNames);

  const intTypes = new Set<string>();
  const structs = new Set<string>();
  const enums = new Set<string>();

  // adjacent string literal concatenation "a" "b"
  t = t.replace(/(__S\d+__)(\s+)(?=__S\d+__)/g, (_, a, ws) => `${a} + ${nl(ws)}`);

  // enums
  t = t.replace(
    /\b(?:typedef\s+)?enum\s+(?:class\s+|struct\s+)?(\w+)?\s*(?::\s*\w+\s*)?\{([^}]*)\}\s*(\w+)?\s*;/g,
    (all, name: string | undefined, body: string, alias: string | undefined) => {
      if (name) {
        intTypes.add(name);
        enums.add(name);
      }
      if (alias) {
        intTypes.add(alias);
        enums.add(alias);
      }
      let val = -1;
      const items = body
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((item) => {
          const [k, v] = item.split("=").map((s) => s.trim());
          intNames.add(k);
          if (v !== undefined) {
            const n = Number(v);
            val = Number.isFinite(n) ? n : val + 1;
            return `${k} = ${v}`;
          }
          val += 1;
          return `${k} = ${val}`;
        });
      return (items.length ? `const ${items.join(", ")};` : "") + nl(all);
    },
  );
  for (const e of enums) t = t.replace(new RegExp(`\\b${escapeRe(e)}::`, "g"), "");

  // structs → classes
  const structRe = /\b(typedef\s+)?struct\s+(\w+)?\s*\{([^{}]*)\}\s*(\w+)?\s*;/g;
  t = t.replace(structRe, (all, _td, name: string | undefined, body: string, alias: string | undefined) => {
    const cname = name || alias;
    if (!cname) return nl(all);
    structs.add(cname);
    if (alias && alias !== cname) structs.add(alias);
    const fields: string[] = [];
    const inits: string[] = [];
    for (const stmt of body.split(";")) {
      const s = stmt.trim();
      if (!s) continue;
      const tm = s.match(new RegExp(`^(?:const\\s+)?(${[...SCALAR_TYPES, ...structs].map(escapeRe).join("|")})\\b\\s*\\**\\s*(.*)$`));
      if (!tm) continue;
      const type = tm[1];
      for (const d of splitTop(tm[2], ",")) {
        const dm = d.trim().match(/^\**\s*(\w+)\s*((?:\[[^\]]*\]\s*)*)(?:=\s*([\s\S]*))?$/);
        if (!dm) continue;
        const fname = dm[1];
        fields.push(fname);
        let init: string;
        if (dm[3] !== undefined) init = dm[3].trim();
        else if (dm[2]) {
          const dims = [...dm[2].matchAll(/\[([^\]]*)\]/g)].map((x) => x[1] || "0");
          init = type === "char" ? '""' : `__arr([${dims.join(",")}], ${type === "bool" || type === "boolean" ? "false" : "0"})`;
        } else init = type === "String" || type === "char" ? '""' : type === "bool" || type === "boolean" ? "false" : structs.has(type) ? `new ${type}()` : "0";
        inits.push(`this.${fname} = ${init};`);
      }
    }
    const cls = `class ${cname} { constructor(){ ${inits.join(" ")} } static __f = ${JSON.stringify(fields)}; }`;
    const extra = alias && name && alias !== name ? ` const ${alias} = ${name};` : "";
    return cls + extra + nl(all);
  });

  const classNames = [...opts.classes, ...structs];
  const typeAlt = [...SCALAR_TYPES, ...intTypes, ...classNames].sort((a, b) => b.length - a.length).map((s) => s.replace(/ /g, "\\s+")).join("|");
  const TYPE = `(?:${typeAlt})`;

  const isClass = (type: string) => classNames.includes(type);
  const normType = (type: string) => type.replace(/\s+/g, " ").trim();

  // ---- function definitions / prototypes
  const funcs = new Set<string>();
  const looksTyped = (params: string) => {
    const p = params.trim();
    if (!p || p === "void") return true;
    return splitTop(p, ",").every((x) => {
      const s = x.trim().replace(/^const\s+/, "");
      return new RegExp(`^(?:${TYPE})\\b`).test(s) || /^[A-Za-z_]\w*\s*[*&]*\s+[A-Za-z_]\w*/.test(s);
    });
  };
  const convParams = (params: string) => {
    const p = params.trim();
    if (!p || p === "void") return "";
    return splitTop(p, ",")
      .map((s) => {
        const [decl, ...def] = s.split("=");
        const m = decl.trim().match(/([A-Za-z_]\w*)\s*(?:\[\s*\w*\s*\])*\s*$/);
        const name = m ? m[1] : "_";
        const tm = decl.trim().replace(/^const\s+/, "").match(new RegExp(`^(${TYPE})\\b\\s*([*&]?)`));
        if (tm && !tm[2] && !/\[/.test(decl)) {
          if (intWrapper(normType(tm[1]), opts.intBits)) intNames.add(name);
          else if (/^(float|double)$/.test(normType(tm[1]))) floatNames.add(name);
        }
        return def.length ? `${name} = ${def.join("=").trim()}` : name;
      })
      .join(", ");
  };
  const fnRe = new RegExp(
    `^([ \\t]*)(?:(?:static|inline|virtual|extern)\\s+)*(?:const\\s+)?(${TYPE})((?:\\s*[*&])*)\\s+(?:(?:IRAM_ATTR|ICACHE_RAM_ATTR)\\s+)?([A-Za-z_]\\w*)\\s*\\(([^()]*)\\)\\s*(?:const\\s*)?(\\{|;|$)`,
    "gm",
  );
  t = t.replace(fnRe, (all, indent: string, _type: string, _ptr: string, name: string, params: string, end: string) => {
    if (["if", "while", "for", "switch", "return", "sizeof"].includes(name)) return all;
    if (!looksTyped(params)) return all;
    if (end === ";") {
      // a prototype, or an object declared with empty parens
      if (isClass(normType(_type)) && !params.trim()) return all;
      funcs.add(name);
      return indent + nl(all);
    }
    funcs.add(name);
    if (!_ptr.trim() && intWrapper(normType(_type), opts.intBits)) intFuncs.add(name);
    return `${indent}async function ${name}(${convParams(params)}) ${end}`;
  });

  // ---- casts
  t = t.replace(new RegExp(`static_cast\\s*<\\s*(?:const\\s+)?(${TYPE})\\s*\\**\\s*>`, "g"), (_, type) => {
    const w = intWrapper(normType(type), opts.intBits);
    return w ?? (normType(type) === "char" ? "__char" : "");
  });
  {
    const castRe = new RegExp(`\\(\\s*(?:const\\s+)?(${TYPE})\\s*\\**\\s*\\)`, "g");
    let out = "";
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = castRe.exec(t))) {
      // must be followed by an operand
      let j = m.index + m[0].length;
      while (t[j] === " " || t[j] === "\t") j++;
      if (!/[\w(\-!~]/.test(t[j] || "")) continue;
      // operand: unary prefix + primary + postfix calls / indexes / members
      let k = j;
      while ("-!~".includes(t[k])) k++;
      if (t[k] === "(") k = matchForward(t, k) + 1;
      else {
        while (/[\w.]/.test(t[k] || "")) k++;
      }
      while (t[k] === "(" || t[k] === "[" || t[k] === ".") {
        if (t[k] === ".") {
          k++;
          while (/\w/.test(t[k] || "")) k++;
        } else k = matchForward(t, k) + 1;
        if (k <= 0) break;
      }
      const type = normType(m[1]);
      const w = intWrapper(type, opts.intBits) ?? (type === "char" ? "__char" : type === "bool" || type === "boolean" ? "__bool" : "");
      out += t.slice(last, m.index) + (w ? `${w}(${t.slice(j, k)})` : `(${t.slice(j, k)})`);
      last = k;
      castRe.lastIndex = k;
    }
    t = out + t.slice(last);
  }

  // ---- declarations
  const varTypes = new Map<string, string>();
  const conflictVars = new Set<string>();
  const hoisted: string[] = [];
  {
    const declRe = new RegExp(
      `(^|[;{}]|\\bfor\\s*\\()([ \\t]*)((?:(?:const|static|volatile|constexpr|register|extern|PROGMEM)\\s+)*)(${TYPE})\\b((?:\\s*[*&])*)\\s*(?:const\\s+)?(?=[A-Za-z_])`,
      "gm",
    );
    let out = "";
    let last = 0;
    let depth = 0;
    let m: RegExpExecArray | null;
    const countDepth = (s: string) => {
      for (const c of s) {
        if (c === "{") depth++;
        else if (c === "}") depth--;
      }
    };
    while ((m = declRe.exec(t))) {
      const startDecl = m.index + m[1].length + m[2].length;
      const bodyStart = m.index + m[0].length;
      // next word must not be a keyword/operator-ish
      const nextWord = t.slice(bodyStart).match(/^[A-Za-z_]\w*/)?.[0] ?? "";
      if (["return", "else", "if", "while", "for", "operator", "const"].includes(nextWord)) continue;
      const isFor = m[1].startsWith("for");
      const end = scanExpr(t, bodyStart, false);
      if (isFor && t[end] !== ";") continue;
      const body = t.slice(bodyStart, end);
      // reject function calls like `String(x)` (handled by needing whitespace) and expressions
      const quals = m[3];
      const type = normType(m[4]);
      const ptr = m[5].includes("*");
      const ref = m[5].includes("&");
      countDepth(t.slice(last, startDecl));
      const isStatic = /\bstatic\b/.test(quals);
      const isConst = /\b(const|constexpr)\b/.test(quals) || /\bconst\b/.test(t.slice(bodyStart - 8, bodyStart));
      const wrap = !ptr ? intWrapper(type, opts.intBits) : null;
      const decls = splitTop(body, ",");
      const outs: string[] = [];
      let bad = false;
      for (const d of decls) {
        const dm = d.match(/^\s*(\**)\s*(&?)\s*([A-Za-z_]\w*)\s*((?:\[[^\]]*\]\s*)*)([\s\S]*)$/);
        if (!dm) {
          bad = true;
          break;
        }
        const name = dm[3];
        const dims = [...dm[4].matchAll(/\[([^\]]*)\]/g)].map((x) => x[1].trim());
        const rest = dm[5].trim();
        let init: string | undefined;
        let ctorArgs: string | undefined;
        if (rest.startsWith("=")) init = rest.slice(1).trim();
        else if (rest.startsWith("(")) ctorArgs = rest.slice(1, rest.lastIndexOf(")"));
        else if (rest.startsWith("{")) init = rest;
        else if (rest) {
          bad = true;
          break;
        }
        const nlInit = nl(rest);
        let expr: string;
        if (dims.length) {
          if (init !== undefined) {
            if (init.startsWith("{")) {
              if (structs.has(type)) expr = `__structArr(${type}, ${init.replace(/\{/g, "[").replace(/\}/g, "]")})`;
              else expr = init.replace(/\{/g, "[").replace(/\}/g, "]");
              // pad fixed-size arrays with zeros (C semantics)
              if (dims[0] && /^\w+$/.test(dims[0]) && !structs.has(type) && type !== "char")
                expr = `__pad(${expr}, ${dims[0]}, ${type === "String" ? '""' : "0"})`;
            } else expr = init;
          } else if (type === "char" && dims.length === 1) expr = '""';
          else if (structs.has(type) || isClass(type)) expr = `__arrOf([${dims.join(",")}], () => new ${type}())`;
          else expr = `__arr([${dims.join(",")}], ${type === "bool" || type === "boolean" ? "false" : type === "String" ? '""' : "0"})`;
        } else if (isClass(type) && !ptr) {
          if (ctorArgs !== undefined) expr = `new ${type}(${ctorArgs})`;
          else if (init !== undefined) {
            if (new RegExp(`^${escapeRe(type)}\\s*\\(`).test(init)) expr = `new ${init}`;
            else if (init.startsWith("{")) expr = `__agg(new ${type}(), ${init.replace(/\{/g, "[").replace(/\}/g, "]")})`;
            else expr = init;
          } else expr = `new ${type}()`;
        } else if (isClass(type) && ptr) {
          expr = init ?? "null";
        } else {
          if (init === undefined && ctorArgs !== undefined) init = ctorArgs;
          if (init === undefined) {
            expr =
              type === "String" || (type === "char" && ptr)
                ? '""'
                : type === "char"
                  ? '""'
                  : type === "bool" || type === "boolean"
                    ? "false"
                    : "0";
          } else if (wrap) expr = `${wrap}(${init})`;
          else if (type === "char" && !ptr) expr = `__char(${init})`;
          else if (type === "bool" || type === "boolean") expr = `__bool(${init})`;
          else expr = init;
        }
        if (!ptr && !ref && !dims.length) {
          const prev = varTypes.get(name);
          if (prev !== undefined && prev !== type) conflictVars.add(name);
          varTypes.set(name, type);
        }
        outs.push(`${name} = ${expr}${nlInit && !expr.includes("\n") ? nlInit : ""}`);
      }
      if (bad || !outs.length) continue;
      const kw = isConst && !isFor ? "const" : "let";
      const stmt = `${kw} ${outs.join(", ")}`;
      out += t.slice(last, startDecl);
      if (isStatic && depth > 0) {
        hoisted.push(`${stmt.replace(/\n/g, " ")};`);
        out += nl(body) + "void 0";
      } else out += stmt;
      countDepth(body);
      last = end;
      declRe.lastIndex = end;
    }
    t = out + t.slice(last);
  }

  // ---- integer assignment semantics (truncate / wrap like the real MCU)
  {
    const intVars = [...varTypes.entries()].filter(([n, ty]) => !conflictVars.has(n) && intWrapper(ty, opts.intBits)).map(([n]) => n);
    if (intVars.length) {
      const re = new RegExp(`(^|[;{}(]|\\belse\\b|\\))([ \\t]*)(${intVars.map(escapeRe).join("|")})\\s*(=|\\+=|-=|\\*=|\\/=|%=|<<=|>>=|&=|\\|=|\\^=)(?!=)`, "gm");
      let out = "";
      let last = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(t))) {
        const name = m[3];
        const op = m[4];
        const exprStart = m.index + m[0].length;
        const end = scanExpr(t, exprStart, true);
        const expr = t.slice(exprStart, end);
        const w = intWrapper(varTypes.get(name)!, opts.intBits)!;
        const rhs = op === "=" ? expr : `${name} ${op.slice(0, -1)} (${expr})`;
        out += t.slice(last, m.index) + m[1] + m[2] + `${name} = ${w}(${rhs.trim()})${nl(expr)}`;
        last = end;
        re.lastIndex = end;
      }
      t = out + t.slice(last);
    }
  }

  // ---- misc C++ → JS
  t = t
    .replace(/->/g, ".")
    .replace(/\b(\w+)::(\w+)/g, "$1.$2")
    .replace(/([(,=]\s*)&(?=[A-Za-z_])/g, "$1")
    .replace(/\b(0[xX][0-9a-fA-F]+)(?:[uU]?[lL]{1,2}|[uU])\b/g, "$1")
    .replace(/\b(\d+\.\d*|\.\d+|\d+)((?:[eE][+-]?\d+)?)(?:[uU]?[lL]{1,2}|[uU]|[fF])\b/g, "$1$2")
    .replace(/\bB([01]{1,8})\b/g, "0b$1")
    .replace(/\.length\(\s*\)/g, ".length")
    .replace(/\b(NULL|nullptr)\b/g, "null")
    .replace(/\b(PROGMEM|IRAM_ATTR|ICACHE_RAM_ATTR|volatile|register|inline)\b/g, "")
    .replace(/\bsizeof\s*\(\s*(\w+)\s*\)\s*\/\s*sizeof\s*\(\s*(?:\1\s*\[\s*0\s*\]|\w+(?:\s+\w+)?)\s*\)/g, "$1.length")
    .replace(/\bsizeof\s*\(/g, "__sizeof(")
    .replace(/\byield\s*\(/g, "__yield(")
    .replace(/(^|[;{}]\s*)(\w+(?:\.\w+)*)\.(trim|toUpperCase|toLowerCase)\(\s*\)\s*;/gm, "$1$2 = $2.$3();")
    .replace(/(^|[;{}]\s*)(\w+(?:\.\w+)*)\.(replace|remove|concat|setCharAt)\(/gm, (_, a, v, fn) => `${a}${v} = ${v}.${fn === "replace" ? "replaceAll" : fn === "concat" ? "concat" : "__" + fn}(`)
    .replace(/(^|[;{}]\s*)(bitWrite|bitSet|bitClear)\(\s*([\w.[\]]+)\s*,/gm, "$1$3 = __$2($3,")
    .replace(/(^|[;{}]\s*)EEPROM\.get\(\s*([^,]+),\s*([\w.[\]]+)\s*\)\s*;/gm, "$1$3 = EEPROM.get($2, $3);")
    .replace(/(^|[;{}]\s*)sprintf\(\s*([\w.[\]]+)\s*,/gm, "$1$2 = __sprintf(")
    .replace(/(^|[;{}]\s*)snprintf\(\s*([\w.[\]]+)\s*,[^,]+,/gm, "$1$2 = __sprintf(")
    .replace(/(^|[;{}]\s*)dtostrf\(([^;]*),\s*([\w.[\]]+)\s*\)\s*;/gm, "$1$3 = __dtostrf($2);")
    .replace(/(^|[;{}]\s*)(?:itoa|ltoa|utoa)\(\s*([^,]+),\s*([\w.[\]]+)\s*,\s*([^)]+)\)\s*;/gm, "$1$3 = __itoa($2, $4);")
    .replace(/(^|[;{}]\s*)strcpy\(\s*([\w.[\]]+)\s*,/gm, "$1$2 = __strcpy(")
    .replace(/(^|[;{}]\s*)strncpy\(\s*([\w.[\]]+)\s*,([^,]+),([^)]+)\)/gm, "$1$2 = __strcpy(($3).slice(0, $4))")
    .replace(/(^|[;{}]\s*)strcat\(\s*([\w.[\]]+)\s*,/gm, "$1$2 += __strcpy(")
    .replace(/(\b[\w.]+(?:\[[^\]]*\])?(?:\(\s*\))?)\s*(==|!=)\s*(__C\d+__)/g, (_, a, op, c) => `(${op === "!=" ? "!" : ""}__ceq(${a}, ${c}))`);

  // ---- await insertion for user functions and blocking built-ins
  const asyncNames = [...funcs, "delay", "__yield", "delayMicroseconds", "pulseIn", "pulseInLong"];
  t = t.replace(new RegExp(`(?<![\\w.$])(?<!function\\s+)(${asyncNames.map(escapeRe).join("|")})\\s*\\(`, "g"), "await $1(");
  t = t.replace(/(\b[A-Za-z_]\w*(?:\[[^\]]*\])?)\.(step|requestTemperatures|connect|readStringUntil|readString|parseInt|parseFloat|readBytesUntil)\s*\(/g, (all, obj: string, meth: string) => {
    // only methods that can block for real on the MCU
    if (meth === "connect" && /^(WiFi)$/.test(obj)) return all;
    return `await ${obj}.${meth}(`;
  });

  // ---- cooperative yields inside loops so infinite loops don't freeze the page
  t = injectYields(t);

  // ---- unmask
  let js = unmask(t, lits);
  const hoist = hoisted.join(" ");
  js = `"use strict";{${hoist}${js}\n;return {setup: typeof setup === "function" ? setup : null, loop: typeof loop === "function" ? loop : null};}`;

  // ---- syntax check
  let ast: ReturnType<typeof parse> | null = null;
  try {
    ast = parse(`(async function(){${js}\n})`, { ecmaVersion: "latest", sourceType: "script", locations: true });
  } catch (e) {
    const err = e as { message: string; loc?: { line: number; column: number } };
    errors.push({ line: err.loc?.line ?? 1, col: err.loc?.column ?? 0, message: friendly(err.message) });
  }
  if (ast) checkIdentifiers(ast, opts.apiNames, errors);
  if (ast && !errors.length) {
    for (const [n, ty] of varTypes) {
      if (conflictVars.has(n)) continue;
      if (intWrapper(ty, opts.intBits)) intNames.add(n);
      else floatNames.add(n);
    }
    for (const n of floatNames) intNames.delete(n);
    const src = `(async function(){${js}\n})`;
    const out = rewriteIntDivision(src, ast, intNames, intFuncs, floatNames);
    if (out !== src) js = out.slice("(async function(){".length, -"\n})".length);
  }
  if (!errors.length) {
    if (!funcs.has("setup")) errors.push({ line: 1, col: 0, message: "undefined reference to `setup()' — every sketch needs void setup()" });
    if (!funcs.has("loop")) errors.push({ line: 1, col: 0, message: "undefined reference to `loop()' — every sketch needs void loop()" });
  }
  return { js, errors, warnings, funcs: [...funcs] };
}

function friendly(msg: string) {
  return msg
    .replace(/\s*\(\d+:\d+\)$/, "")
    .replace(/^Unexpected token/, "expected expression or ';' before token")
    .replace(/^Identifier '(\w+)' has already been declared/, "redeclaration of '$1'");
}

function injectYields(t: string): string {
  const edits: [number, string][] = [];
  const re = /\b(while|for|do)\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    const kw = m[1];
    let i = m.index + kw.length;
    while (/\s/.test(t[i] || "")) i++;
    if (kw === "do") {
      if (t[i] === "{") edits.push([i + 1, " await __y();"]);
      continue;
    }
    if (t[i] !== "(") continue;
    const close = matchForward(t, i);
    if (close < 0) continue;
    let j = close + 1;
    while (/\s/.test(t[j] || "")) j++;
    if (t[j] === "{") edits.push([j + 1, " await __y();"]);
    else if (t[j] === ";") {
      if (kw === "while") {
        // do { } while (x);  → leave alone
        let k = m.index - 1;
        while (k >= 0 && /\s/.test(t[k])) k--;
        if (t[k] === "}") {
          const open = matchBackward(t, k);
          const before = t.slice(Math.max(0, open - 12), open).trimEnd();
          if (/\bdo$/.test(before)) continue;
        }
      }
      edits.push([j, "{ await __y(); }"]);
      edits.push([j + 1, "\u0000"]); // marker to drop the ';'
    } else {
      const end = scanExpr(t, j, false);
      edits.push([j, "{ await __y(); "]);
      edits.push([end + 1, " }"]);
    }
  }
  edits.sort((a, b) => b[0] - a[0]);
  let out = t;
  for (const [pos, ins] of edits) {
    if (ins === "\u0000") {
      out = out.slice(0, pos - 1) + out.slice(pos);
      continue;
    }
    out = out.slice(0, pos) + ins + out.slice(pos);
  }
  return out;
}

const INT_CALLS = new Set([
  "millis",
  "micros",
  "analogRead",
  "digitalRead",
  "map",
  "random",
  "pulseIn",
  "pulseInLong",
  "int",
  "long",
  "byte",
  "word",
  "__i16",
  "__u16",
  "__i32",
  "__u32",
  "__u8",
  "__i8",
  "bitRead",
  "highByte",
  "lowByte",
  "strlen",
  "touchRead",
]);
const INT_METHODS = new Set(["available", "read", "peek", "parseInt", "toInt", "indexOf", "lastIndexOf", "numPixels", "charsProcessed", "getDeviceCount", "readMicroseconds", "status", "RSSI"]);

/** Rewrites `a / b` into integer division when both operands are integer-typed (C semantics). */
const FLOAT_CALLS = new Set(["sqrt", "pow", "sin", "cos", "tan", "asin", "acos", "atan", "atan2", "exp", "log", "log10", "fabs", "float", "double", "radians", "degrees", "fmod", "hypot", "cbrt"]);
const FLOAT_METHODS = new Set([
  "readTemperature",
  "readHumidity",
  "readPressure",
  "readAltitude",
  "getTempCByIndex",
  "getTempFByIndex",
  "lat",
  "lng",
  "kmph",
  "mph",
  "mps",
  "knots",
  "meters",
  "feet",
  "deg",
  "hdop",
  "toFloat",
  "toDouble",
  "computeHeatIndex",
  "convertCtoF",
  "convertFtoC",
  "parseFloat",
]);
const FLOAT_PROPS = new Set(["x", "y", "z", "temperature", "pressure", "relative_humidity"]);

function rewriteIntDivision(src: string, ast: unknown, ints: Set<string>, intFuncs: Set<string>, floats: Set<string> = new Set()): string {
  type N = { type: string; start: number; end: number; [k: string]: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const isInt = (n: N | null | undefined): boolean => {
    if (!n) return false;
    switch (n.type) {
      case "Literal":
        return typeof n.value === "number" && Number.isInteger(n.value) && !/[.eE]/.test(String(n.raw));
      case "Identifier":
        return ints.has(n.name);
      case "UnaryExpression":
        return (n.operator === "-" || n.operator === "+" || n.operator === "~") && isInt(n.argument);
      case "AwaitExpression":
        return isInt(n.argument);
      case "UpdateExpression":
        return isInt(n.argument);
      case "BinaryExpression":
        if (["+", "-", "*", "/", "%"].includes(n.operator)) return isInt(n.left) && isInt(n.right);
        return ["<<", ">>", ">>>", "&", "|", "^"].includes(n.operator);
      case "ConditionalExpression":
        return isInt(n.consequent) && isInt(n.alternate);
      case "CallExpression": {
        const c = n.callee as N;
        if (c.type === "Identifier") {
          if (INT_CALLS.has(c.name) || intFuncs.has(c.name)) return true;
          if (["constrain", "min", "max", "abs"].includes(c.name)) return (n.arguments as N[]).every(isInt);
          return false;
        }
        if (c.type === "MemberExpression" && !c.computed) return INT_METHODS.has((c.property as N).name);
        return false;
      }
      case "MemberExpression":
        return !n.computed && (n.property as N).name === "length";
      default:
        return false;
    }
  };
  const isStr = (n: N) => n.type === "Literal" && typeof n.value === "string";
  const isFloat = (n: N | null | undefined): boolean => {
    if (!n) return false;
    switch (n.type) {
      case "Literal":
        return typeof n.value === "number" && /[.eE]/.test(String(n.raw)) && !/^0x/i.test(String(n.raw));
      case "Identifier":
        return floats.has(n.name);
      case "UnaryExpression":
        return n.operator === "-" && isFloat(n.argument);
      case "AwaitExpression":
        return isFloat(n.argument);
      case "BinaryExpression":
        return ["+", "-", "*", "/"].includes(n.operator) && !isStr(n.left) && !isStr(n.right) && (isFloat(n.left) || isFloat(n.right));
      case "ConditionalExpression":
        return isFloat(n.consequent) && isFloat(n.alternate);
      case "CallExpression": {
        const c = n.callee as N;
        if (c.type === "Identifier") return FLOAT_CALLS.has(c.name);
        if (c.type === "MemberExpression" && !c.computed) return FLOAT_METHODS.has((c.property as N).name);
        return false;
      }
      case "MemberExpression":
        return !n.computed && FLOAT_PROPS.has((n.property as N).name);
      default:
        return false;
    }
  };
  const edits: [number, number, string][] = [];
  const visit = (n: unknown) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(visit);
    const node = n as N;
    if (node.type === "CallExpression" && (node.arguments as N[]).length === 1 && isFloat((node.arguments as N[])[0])) {
      const c = node.callee as N;
      const isPrint = c.type === "MemberExpression" && !c.computed && ["print", "println"].includes((c.property as N).name);
      const isString = c.type === "Identifier" && c.name === "String";
      // Arduino prints floats with 2 decimals by default (even 48.0 → "48.00")
      if (isPrint || isString) edits.push([(node.arguments as N[])[0].end, 0, ", 2"]);
    }
    if (node.type === "BinaryExpression" && node.operator === "/" && isInt(node.left) && isInt(node.right)) {
      const op = src.indexOf("/", (node.left as N).end);
      if (op > 0 && op < (node.right as N).start) {
        edits.push([node.start, 0, "__idiv("]);
        edits.push([op, 1, ","]);
        edits.push([node.end, 0, ")"]);
      }
    }
    for (const k in node) if (k !== "loc" && typeof node[k] === "object") visit(node[k]);
  };
  visit(ast);
  if (!edits.length) return src;
  edits.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  let out = src;
  for (const [pos, del, ins] of edits) out = out.slice(0, pos) + ins + out.slice(pos + del);
  return out;
}

const JS_GLOBALS = new Set([
  "Math",
  "Number",
  "Array",
  "Object",
  "JSON",
  "undefined",
  "NaN",
  "Infinity",
  "isFinite",
  "parseFloat",
  "parseInt",
  "Date",
  "console",
  "Promise",
  "Error",
  "Symbol",
  "Uint8Array",
  "BigInt",
  "arguments",
]);

type Node = { type: string; [k: string]: unknown; loc?: { start: { line: number; column: number } } };

function checkIdentifiers(ast: unknown, api: Set<string>, errors: CompileMsg[]) {
  const declared = new Set<string>();
  const collectPattern = (p: Node | null) => {
    if (!p) return;
    if (p.type === "Identifier") declared.add(p.name as string);
    else if (p.type === "AssignmentPattern") collectPattern(p.left as Node);
    else if (p.type === "ArrayPattern") (p.elements as Node[]).forEach(collectPattern);
    else if (p.type === "ObjectPattern") (p.properties as Node[]).forEach((pr) => collectPattern((pr.value as Node) ?? null));
    else if (p.type === "RestElement") collectPattern(p.argument as Node);
  };
  const walkDecl = (n: unknown) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(walkDecl);
    const node = n as Node;
    if (node.type === "VariableDeclarator") collectPattern(node.id as Node);
    if (node.type === "FunctionDeclaration" || node.type === "ClassDeclaration") declared.add((node.id as Node).name as string);
    if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression")
      (node.params as Node[]).forEach(collectPattern);
    if (node.type === "CatchClause") collectPattern(node.param as Node);
    for (const k in node) if (k !== "loc" && typeof node[k] === "object") walkDecl(node[k]);
  };
  walkDecl(ast);
  const reported = new Set<string>();
  const visit = (n: unknown, parent: Node | null, key: string) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach((c) => visit(c, parent, key));
    const node = n as Node;
    if (node.type === "Identifier") {
      const name = node.name as string;
      if (parent) {
        if ((parent.type === "MemberExpression" && key === "property" && !parent.computed) ||
          ((parent.type === "Property" || parent.type === "MethodDefinition" || parent.type === "PropertyDefinition") && key === "key" && !parent.computed) ||
          parent.type === "LabeledStatement" || parent.type === "BreakStatement" || parent.type === "ContinueStatement" ||
          (parent.type === "UnaryExpression" && parent.operator === "typeof"))
          return;
      }
      if (!declared.has(name) && !api.has(name) && !JS_GLOBALS.has(name) && !name.startsWith("__") && !reported.has(name)) {
        reported.add(name);
        errors.push({ line: node.loc?.start.line ?? 1, col: node.loc?.start.column ?? 0, message: `'${name}' was not declared in this scope` });
      }
      return;
    }
    for (const k in node) if (k !== "loc" && typeof node[k] === "object") visit(node[k], node, k);
  };
  // need locations: re-parse is avoided by using acorn's `locations` – fall back to search
  visit(ast, null, "");
}

export function parseWithLocations(code: string) {
  return parse(code, { ecmaVersion: "latest", sourceType: "script", locations: true });
}

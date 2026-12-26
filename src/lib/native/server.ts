/**
 * Native firmware toolchain (Node only, development only).
 *
 *  - inspectProject(): reads a PlatformIO project (platformio.ini, sources, libraries).
 *  - buildProject():   compiles it with the host C++ compiler against the simulated ESP32 layer in
 *                      native/esp32-host, PlatformIO-style output, per-file object cache.
 *  - sessions:         runs a built firmware as a child process and bridges its JSON-line protocol
 *                      (native/PROTOCOL.md) to browser clients.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// ------------------------------------------------------------------ paths
export const LEARNIOT_HOME = path.join(os.homedir(), ".learniot");
export const BUILD_ROOT = path.join(LEARNIOT_HOME, "build");
export const BOARDS_ROOT = path.join(LEARNIOT_HOME, "boards");

function halDir() {
  return process.env.LEARNIOT_HAL_DIR || path.join(process.cwd(), "native", "esp32-host");
}

export function devOnly(): Response | null {
  if (process.env.NODE_ENV === "production") {
    return Response.json({ ok: false, error: "Native firmware builds are only available in development (npm run dev)." }, { status: 403 });
  }
  return null;
}

// ------------------------------------------------------------ platformio.ini
type IniSection = Record<string, string>;

function parseIni(text: string): Record<string, IniSection> {
  const out: Record<string, IniSection> = {};
  let section: IniSection | null = null;
  let lastKey = "";
  for (const raw of text.split(/\r?\n/)) {
    if (/^\s*[;#]/.test(raw) || !raw.trim()) {
      if (!raw.trim()) lastKey = "";
      continue;
    }
    const sec = raw.match(/^\s*\[([^\]]+)\]/);
    if (sec) {
      section = out[sec[1].trim()] ??= {};
      lastKey = "";
      continue;
    }
    if (!section) continue;
    const line = raw.replace(/\s+;.*$/, "");
    if (/^\s/.test(raw) && lastKey) {
      section[lastKey] = (section[lastKey] ? section[lastKey] + "\n" : "") + line.trim();
      continue;
    }
    const kv = line.match(/^([^=]+?)\s*=\s*(.*)$/);
    if (kv) {
      lastKey = kv[1].trim();
      section[lastKey] = kv[2].trim();
    }
  }
  return out;
}

function tokenize(s: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

function walk(dir: string, exts: string[], skipDirs: string[] = []): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!skipDirs.includes(e.name)) out.push(...walk(p, exts, skipDirs));
    } else if (exts.includes(path.extname(e.name).toLowerCase())) out.push(p);
  }
  return out;
}

const SRC_EXT = [".c", ".cpp", ".cc", ".cxx"];
const HDR_EXT = [".h", ".hpp", ".hh", ".hxx", ".inc", ".ipp", ".tpp"];

export interface LibInfo {
  name: string;
  version: string;
  dir: string;
  srcDir: string;
  sources: string[];
}

export interface ProjectInfo {
  ok: boolean;
  error?: string;
  dir: string;
  name: string;
  env: string;
  envs: string[];
  board: string;
  platform: string;
  framework: string;
  sources: string[];
  libs: { name: string; version: string }[];
  includeDirs: string[];
  defines: string[];
  readme: string;
  // internal
  _libs?: LibInfo[];
  _flags?: string[];
  _srcFiles?: string[];
}

function libVersion(dir: string): string {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, "library.json"), "utf8"));
    if (j.version) return String(j.version);
  } catch {
    /* none */
  }
  try {
    const m = fs.readFileSync(path.join(dir, "library.properties"), "utf8").match(/^version=(.*)$/m);
    if (m) return m[1].trim();
  } catch {
    /* none */
  }
  return "";
}

function collectLib(dir: string): LibInfo {
  const srcDir = fs.existsSync(path.join(dir, "src")) ? path.join(dir, "src") : dir;
  const sources =
    srcDir === dir
      ? fs
          .readdirSync(dir)
          .filter((f) => SRC_EXT.includes(path.extname(f).toLowerCase()))
          .map((f) => path.join(dir, f))
      : walk(srcDir, SRC_EXT, ["examples", "test", "tests", "extras"]);
  return { name: path.basename(dir), version: libVersion(dir), dir, srcDir, sources };
}

export function inspectProject(dirIn: string, envIn?: string): ProjectInfo {
  const dir = path.resolve(String(dirIn || ""));
  const empty: ProjectInfo = { ok: false, dir, name: path.basename(dir), env: "", envs: [], board: "", platform: "", framework: "", sources: [], libs: [], includeDirs: [], defines: [], readme: "" };
  const iniPath = path.join(dir, "platformio.ini");
  if (!fs.existsSync(iniPath)) return { ...empty, error: `No platformio.ini in ${dir}` };
  const ini = parseIni(fs.readFileSync(iniPath, "utf8"));
  const envs = Object.keys(ini)
    .filter((k) => k.startsWith("env:"))
    .map((k) => k.slice(4));
  const defaultEnvs = (ini.platformio?.default_envs ?? "").split(/[\s,]+/).filter(Boolean);
  const env = envIn && envs.includes(envIn) ? envIn : (defaultEnvs.find((e) => envs.includes(e)) ?? envs.find((e) => ini[`env:${e}`]?.platform !== "native") ?? envs[0] ?? "");
  if (!env) return { ...empty, envs, error: "platformio.ini has no [env:…] section" };
  const cfg: IniSection = { ...(ini.env ?? {}), ...(ini[`env:${env}`] ?? {}) };

  const srcFiles = walk(path.join(dir, "src"), SRC_EXT);
  const libs: LibInfo[] = [];
  const libRoot = path.join(dir, "lib");
  if (fs.existsSync(libRoot))
    for (const e of fs.readdirSync(libRoot, { withFileTypes: true })) if (e.isDirectory() && !e.name.startsWith(".")) libs.push(collectLib(path.join(libRoot, e.name)));
  const depRoot = path.join(dir, ".pio", "libdeps", env);
  if (fs.existsSync(depRoot))
    for (const e of fs.readdirSync(depRoot, { withFileTypes: true })) if (e.isDirectory() && !e.name.startsWith(".")) libs.push(collectLib(path.join(depRoot, e.name)));

  // Library Dependency Finder (chain mode): keep only libraries the project actually #includes
  const includesOf = (files: string[]) => {
    const names = new Set<string>();
    for (const f of files) {
      let text = "";
      try {
        text = fs.readFileSync(f, "utf8");
      } catch {
        continue;
      }
      for (const m of text.matchAll(/^\s*#\s*include\s*[<"]([^>"]+)[>"]/gm)) {
        names.add(m[1]);
        names.add(path.basename(m[1]));
      }
    }
    return names;
  };
  const libHeaders = new Map<LibInfo, Set<string>>();
  for (const l of libs) {
    const hs = new Set<string>();
    for (const h of walk(l.srcDir, HDR_EXT, ["examples", "test", "tests", "extras"])) {
      hs.add(path.relative(l.srcDir, h));
      hs.add(path.basename(h));
    }
    libHeaders.set(l, hs);
  }
  const used = new Set<LibInfo>();
  let wanted = includesOf([...srcFiles, ...walk(path.join(dir, "include"), HDR_EXT), ...walk(path.join(dir, "src"), HDR_EXT)]);
  for (let round = 0; round < 8; round++) {
    const added: LibInfo[] = [];
    for (const l of libs) {
      if (used.has(l)) continue;
      for (const h of libHeaders.get(l)!) {
        if (wanted.has(h)) {
          used.add(l);
          added.push(l);
          break;
        }
      }
    }
    if (!added.length) break;
    wanted = new Set([...wanted, ...includesOf(added.flatMap((l) => [...l.sources, ...walk(l.srcDir, HDR_EXT, ["examples", "test", "tests", "extras"])]))]);
  }
  libs.splice(0, libs.length, ...libs.filter((l) => used.has(l)));

  // flags
  const unflags = new Set(tokenize(cfg.build_unflags ?? ""));
  const raw = tokenize(cfg.build_flags ?? "").filter((t) => !unflags.has(t));
  const flags: string[] = [];
  const defines: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    let t = raw[i];
    if ((t === "-D" || t === "-I") && raw[i + 1]) t = t + raw[++i];
    if (t.startsWith("-D")) {
      flags.push(t);
      defines.push(t.slice(2));
    } else if (t.startsWith("-I")) flags.push("-I" + path.resolve(dir, t.slice(2)));
    else if (t.startsWith("-W") && t !== "-Werror" && !t.startsWith("-Werror=")) flags.push(t);
    // -std / -m (xtensa) / -O / everything else: the host build decides
  }

  const includeDirs = [path.join(dir, "include"), path.join(dir, "src"), ...libs.map((l) => l.srcDir)].filter((d) => fs.existsSync(d));
  let readme = "";
  for (const f of ["README.md", "readme.md", "README"]) {
    const p = path.join(dir, f);
    if (fs.existsSync(p)) {
      readme = fs.readFileSync(p, "utf8").slice(0, 4000);
      break;
    }
  }
  const rel = (p: string) => path.relative(dir, p);
  return {
    ok: true,
    dir,
    name: path.basename(dir),
    env,
    envs,
    board: cfg.board ?? "",
    platform: cfg.platform ?? "",
    framework: cfg.framework ?? "",
    sources: [...srcFiles, ...libs.flatMap((l) => l.sources)].map(rel),
    libs: libs.map((l) => ({ name: l.name, version: l.version })),
    includeDirs: includeDirs.map(rel),
    defines,
    readme,
    _libs: libs,
    _flags: flags,
    _srcFiles: srcFiles,
  };
}

// ------------------------------------------------------------------ build
interface Job {
  src: string;
  obj: string;
  display: string;
  cxx: boolean;
  extraInc: string[];
}

function run(cmd: string, args: string[], cwd?: string): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("error", (e) => resolve({ code: 127, out: String(e) }));
    p.on("close", (code) => resolve({ code: code ?? 1, out }));
  });
}

function mtime(p: string) {
  try {
    return fs.statSync(p).mtimeMs;
  } catch {
    return 0;
  }
}

function maxMtime(files: string[]) {
  let m = 0;
  for (const f of files) m = Math.max(m, mtime(f));
  return m;
}

const bar = (pct: number) => `[${"=".repeat(Math.max(0, Math.min(10, Math.round(pct / 10)))).padEnd(10, " ")}]`;
const banner = (text: string) => {
  const pad = Math.max(0, 80 - text.length - 2);
  return `${"=".repeat(Math.floor(pad / 2))} ${text} ${"=".repeat(Math.ceil(pad / 2))}`;
};

/** Real ESP32 sizes from a PlatformIO build of the same project, if it is newer than every source. */
async function xtensaSizes(dir: string, env: string, newestSource: number) {
  const elf = path.join(dir, ".pio", "build", env, "firmware.elf");
  const tool = path.join(os.homedir(), ".platformio", "packages", "toolchain-xtensa-esp32", "bin", "xtensa-esp32-elf-size");
  if (!fs.existsSync(elf) || !fs.existsSync(tool) || mtime(elf) < newestSource) return null;
  const r = await run(tool, ["-A", elf]);
  if (r.code !== 0) return null;
  const sec: Record<string, number> = {};
  for (const line of r.out.split("\n")) {
    const m = line.match(/^(\.\S+)\s+(\d+)\s+\d+/);
    if (m) sec[m[1]] = Number(m[2]);
  }
  const ram = (sec[".dram0.data"] ?? 0) + (sec[".dram0.bss"] ?? 0) + (sec[".noinit"] ?? 0);
  const flash =
    (sec[".iram0.vectors"] ?? 0) + (sec[".iram0.text"] ?? 0) + (sec[".dram0.data"] ?? 0) + (sec[".flash.text"] ?? 0) + (sec[".flash.rodata"] ?? 0) + (sec[".flash.appdesc"] ?? 0) + (sec[".rtc.text"] ?? 0) + (sec[".rtc.data"] ?? 0);
  return ram && flash ? { ram, flash, real: true } : null;
}

export async function* buildProject(dirIn: string, envIn?: string): AsyncGenerator<string> {
  const started = Date.now();
  const info = inspectProject(dirIn, envIn);
  const result = (o: Record<string, unknown>) => `@@RESULT ${JSON.stringify(o)}\n`;
  if (!info.ok) {
    yield `Error: ${info.error}\n`;
    yield result({ ok: false, error: info.error });
    return;
  }
  const { dir, env } = info;
  const hal = halDir();
  const halInc = path.join(hal, "include");
  const halSrc = path.join(hal, "src");
  if (!fs.existsSync(halInc)) {
    yield `Error: simulated ESP32 layer not found at ${hal}\n`;
    yield result({ ok: false, error: "HAL missing" });
    return;
  }
  const cxx = process.env.CXX || "c++";
  const cc = process.env.CC || "cc";
  const version = (await run(cxx, ["--version"])).out.split("\n")[0] || cxx;

  yield `Processing ${env} (platform: ${info.platform || "?"}; board: ${info.board || "?"}; framework: ${info.framework || "?"})\n`;
  yield `${"-".repeat(80)}\n`;
  yield `Toolchain: ${version} → simulated ESP32 (LearnIOT native/esp32-host)\n`;
  yield `LDF: Library Dependency Finder -> https://bit.ly/configure-pio-ldf\nLDF Modes: Finder ~ chain, Compatibility ~ soft\n`;
  const libs = info._libs ?? [];
  yield `Found ${libs.length} compatible librar${libs.length === 1 ? "y" : "ies"}\nScanning dependencies...\nDependency Graph\n`;
  for (const l of libs) yield `|-- ${l.name}${l.version ? ` @ ${l.version}` : ""}\n`;
  yield `Building in release mode\n`;

  const key = createHash("sha1").update(`${dir}\0${env}`).digest("hex").slice(0, 16);
  const out = path.join(BUILD_ROOT, key);
  fs.mkdirSync(path.join(out, "obj"), { recursive: true });

  const projectFlags = info._flags ?? [];
  const common = [
    "-g",
    "-O1",
    "-pthread",
    "-fno-omit-frame-pointer",
    "-DESP32",
    "-DARDUINO=10819",
    "-DARDUINO_ARCH_ESP32",
    "-DARDUINO_ESP32_DEV",
    "-DESP_PLATFORM",
    "-DLEARNIOT_NATIVE",
    "-DF_CPU=240000000L",
    "-fdiagnostics-color=never",
    ...projectFlags,
    `-I${halInc}`,
  ];
  const incs = [halInc, ...info.includeDirs.map((d) => path.join(dir, d))].map((d) => `-I${d}`);
  const flagsKey = JSON.stringify({ common, incs, cxx, cc });
  const flagsFile = path.join(out, "flags.json");
  const flagsChanged = !fs.existsSync(flagsFile) || fs.readFileSync(flagsFile, "utf8") !== flagsKey;

  const projectHeaders = [
    ...walk(path.join(dir, "include"), HDR_EXT),
    ...walk(path.join(dir, "src"), HDR_EXT),
    ...libs.flatMap((l) => walk(l.srcDir, HDR_EXT)),
  ];
  const halHeaders = [...walk(halInc, HDR_EXT), ...walk(halSrc, HDR_EXT)];
  const hdrTime = maxMtime([...projectHeaders, ...halHeaders]);

  const jobs: Job[] = [];
  const objName = (p: string) => p.replace(/[\\/:]/g, "_") + ".o";
  for (const f of info._srcFiles ?? []) {
    const rel = path.relative(path.join(dir, "src"), f);
    jobs.push({ src: f, obj: path.join(out, "obj", "src_" + objName(rel)), display: `.pio/build/${env}/src/${rel}.o`, cxx: !f.endsWith(".c"), extraInc: [] });
  }
  for (const l of libs) {
    const h = createHash("md5").update(l.dir).digest("hex").slice(0, 3);
    for (const f of l.sources) {
      const rel = path.relative(l.srcDir, f);
      jobs.push({ src: f, obj: path.join(out, "obj", `lib${h}_${l.name}_` + objName(rel)), display: `.pio/build/${env}/lib${h}/${l.name}/${rel}.o`, cxx: !f.endsWith(".c"), extraInc: [] });
    }
  }
  for (const f of walk(halSrc, SRC_EXT)) {
    jobs.push({ src: f, obj: path.join(out, "obj", "FrameworkArduino_" + objName(path.basename(f))), display: `.pio/build/${env}/FrameworkArduino/${path.basename(f)}.o`, cxx: true, extraInc: [`-I${halSrc}`] });
  }

  const stale = jobs.filter((j) => flagsChanged || mtime(j.obj) < Math.max(mtime(j.src), hdrTime));
  const queue = [...stale];
  const chunks: string[] = [];
  let wake: (() => void) | null = null;
  let failed: Job | null = null;
  let active = 0;
  const workers = Math.max(1, Math.min(os.cpus().length, 10));
  const pump = () => {
    while (active < workers && queue.length && !failed) {
      const j = queue.shift()!;
      active++;
      chunks.push(`Compiling ${j.display}\n`);
      wake?.();
      const args = [...(j.cxx ? ["-std=gnu++17"] : ["-std=gnu11"]), ...common, ...j.extraInc, ...incs, "-c", j.src, "-o", j.obj];
      run(j.cxx ? cxx : cc, args, dir).then((r) => {
        active--;
        if (r.out.trim()) chunks.push(r.out.endsWith("\n") ? r.out : r.out + "\n");
        if (r.code !== 0) {
          try {
            fs.unlinkSync(j.obj);
          } catch {
            /* none */
          }
          if (!failed) {
            failed = j;
            chunks.push(`*** [${j.display}] Error 1\n`);
          }
        }
        pump();
        wake?.();
      });
    }
  };
  pump();
  while (active > 0 || (queue.length && !failed) || chunks.length) {
    if (chunks.length) {
      yield chunks.splice(0).join("");
      continue;
    }
    await new Promise<void>((r) => (wake = r));
    wake = null;
  }
  const secs = ((Date.now() - started) / 1000).toFixed(2);
  if (failed) {
    yield banner(`[FAILED] Took ${secs} seconds`) + "\n";
    yield result({ ok: false, error: `compile error in ${(failed as Job).display}` });
    return;
  }
  fs.writeFileSync(flagsFile, flagsKey);

  const binary = path.join(out, "firmware");
  const newestObj = maxMtime(jobs.map((j) => j.obj));
  if (stale.length || !fs.existsSync(binary) || mtime(binary) < newestObj) {
    yield `Linking .pio/build/${env}/firmware.elf\n`;
    const link = await run(cxx, ["-pthread", ...jobs.map((j) => j.obj), "-o", binary, ...(process.platform === "linux" ? ["-lm"] : [])]);
    if (link.out.trim()) yield link.out.endsWith("\n") ? link.out : link.out + "\n";
    if (link.code !== 0) {
      yield banner(`[FAILED] Took ${((Date.now() - started) / 1000).toFixed(2)} seconds`) + "\n";
      yield result({ ok: false, error: "link failed" });
      return;
    }
  }
  yield `Retrieving maximum program size .pio/build/${env}/firmware.elf\nChecking size .pio/build/${env}/firmware.elf\n`;
  // host binary size (what actually runs) and the ESP32 estimate shown in the bars
  let textBytes = 0;
  let dataBytes = 0;
  const sz = await run("size", [binary]);
  const line = sz.out.split("\n").find((l) => /^\s*\d/.test(l));
  if (line) {
    const n = line.trim().split(/\s+/).map(Number);
    textBytes = n[0] || 0;
    dataBytes = n[1] || 0;
  }
  const newestSource = maxMtime([...jobs.filter((j) => !j.display.includes("FrameworkArduino")).map((j) => j.src), ...projectHeaders]);
  const real = await xtensaSizes(dir, env, newestSource);
  // calibrated against a real espressif32@6.9 build of a comparable project (host text ×1.2, data ×0.5)
  const ram = real?.ram ?? Math.round(21500 + dataBytes * 0.5);
  const flash = real?.flash ?? Math.round(215000 + textBytes * 1.2);
  yield `Advanced Memory Usage is available via "PlatformIO Home > Project Inspect"\n`;
  const pr = (ram / 327680) * 100;
  const pf = (flash / 1310720) * 100;
  yield `RAM:   ${bar(pr)} ${pr.toFixed(1).padStart(5)}% (used ${ram} bytes from 327680 bytes)\n`;
  yield `Flash: ${bar(pf)} ${pf.toFixed(1).padStart(5)}% (used ${flash} bytes from 1310720 bytes)${real ? "" : "  (estimated)"}\n`;
  yield banner(`[SUCCESS] Took ${((Date.now() - started) / 1000).toFixed(2)} seconds`) + "\n";
  yield result({ ok: true, binary, textBytes, dataBytes, ram, flash, compiled: stale.length, env });
}

// --------------------------------------------------------------- sessions
type Client = (line: string) => void;
interface Session {
  id: string;
  proc: ChildProcess | null;
  clients: Set<Client>;
  backlog: string[];
  stateDir: string;
}

const g = globalThis as unknown as { __learniotNativeSessions?: Map<string, Session> };
const sessions: Map<string, Session> = (g.__learniotNativeSessions ??= new Map());

const safeId = (s: string) => String(s || "default").replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 80);

function session(id: string): Session {
  const sid = safeId(id);
  let s = sessions.get(sid);
  if (!s) {
    s = { id: sid, proc: null, clients: new Set(), backlog: [], stateDir: path.join(BOARDS_ROOT, sid) };
    sessions.set(sid, s);
  }
  return s;
}

function broadcast(s: Session, line: string) {
  if (!s.clients.size) {
    s.backlog.push(line);
    if (s.backlog.length > 5000) s.backlog.splice(0, s.backlog.length - 5000);
    return;
  }
  for (const c of s.clients) c(line);
}

export function subscribe(id: string, client: Client): () => void {
  const s = session(id);
  const backlog = s.backlog.splice(0);
  for (const l of backlog) client(l);
  s.clients.add(client);
  return () => {
    s.clients.delete(client);
  };
}

export interface StartOptions {
  session: string;
  binary: string;
  stateDir?: string;
  wake?: string;
  ext1Status?: number | string;
}

export function startSession(o: StartOptions): { ok: boolean; stateDir?: string; error?: string } {
  const binary = path.resolve(String(o.binary || ""));
  if (!binary.startsWith(BUILD_ROOT + path.sep) || !fs.existsSync(binary)) return { ok: false, error: "unknown firmware binary (build it first)" };
  const s = session(o.session);
  if (o.stateDir) {
    const sd = path.resolve(o.stateDir);
    if (!sd.startsWith(LEARNIOT_HOME + path.sep)) return { ok: false, error: "stateDir must be inside ~/.learniot" };
    s.stateDir = sd;
  }
  fs.mkdirSync(s.stateDir, { recursive: true });
  killProc(s, true);
  s.backlog = [];
  const wake = ["poweron", "timer", "ext1", "sw", "wdt"].includes(String(o.wake)) ? String(o.wake) : "poweron";
  const proc = spawn(binary, [], {
    env: {
      ...process.env,
      LEARNIOT_STATE_DIR: s.stateDir,
      LEARNIOT_WAKE: wake,
      LEARNIOT_EXT1_STATUS: o.ext1Status !== undefined ? String(o.ext1Status) : "0",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  s.proc = proc;
  let outBuf = "";
  proc.stdout?.setEncoding("utf8");
  proc.stdout?.on("data", (d: string) => {
    if (s.proc !== proc) return;
    outBuf += d;
    let i: number;
    while ((i = outBuf.indexOf("\n")) >= 0) {
      const line = outBuf.slice(0, i);
      outBuf = outBuf.slice(i + 1);
      if (line.trim()) broadcast(s, line);
    }
  });
  let errBuf = "";
  proc.stderr?.setEncoding("utf8");
  proc.stderr?.on("data", (d: string) => {
    if (s.proc !== proc) return;
    errBuf += d;
    let i: number;
    while ((i = errBuf.indexOf("\n")) >= 0) {
      const text = errBuf.slice(0, i);
      errBuf = errBuf.slice(i + 1);
      broadcast(s, JSON.stringify({ t: "stderr", text }));
    }
  });
  proc.stdin?.on("error", () => {
    /* process gone */
  });
  proc.on("error", (e) => broadcast(s, JSON.stringify({ t: "stderr", text: `failed to start firmware: ${e.message}` })));
  proc.on("exit", (code, signal) => {
    if ((proc as ChildProcess & { __replaced?: boolean }).__replaced) return;
    if (s.proc === proc) s.proc = null;
    broadcast(s, JSON.stringify({ t: "exit", code, signal }));
  });
  return { ok: true, stateDir: s.stateDir };
}

function killProc(s: Session, replaced: boolean) {
  const p = s.proc;
  if (!p) return;
  if (replaced) (p as ChildProcess & { __replaced?: boolean }).__replaced = true;
  s.proc = replaced ? null : p;
  try {
    p.stdin?.end();
  } catch {
    /* ignore */
  }
  p.kill("SIGKILL");
}

export function sendToSession(id: string, msgs: unknown[]): { ok: boolean; error?: string } {
  const s = sessions.get(safeId(id));
  const p = s?.proc;
  if (!p || !p.stdin || p.stdin.destroyed) return { ok: false, error: "firmware not running" };
  const text = msgs.map((m) => JSON.stringify(m)).join("\n") + "\n";
  p.stdin.write(text);
  return { ok: true };
}

export function stopSession(id: string): { ok: boolean } {
  const s = sessions.get(safeId(id));
  if (s) killProc(s, false);
  return { ok: true };
}

export function eraseSession(id: string): { ok: boolean; stateDir: string } {
  const s = session(id);
  killProc(s, true);
  if (s.stateDir.startsWith(LEARNIOT_HOME + path.sep)) fs.rmSync(s.stateDir, { recursive: true, force: true });
  return { ok: true, stateDir: s.stateDir };
}

export function sessionInfo(id: string) {
  const s = sessions.get(safeId(id));
  return { running: !!s?.proc, stateDir: s?.stateDir ?? path.join(BOARDS_ROOT, safeId(id)), clients: s?.clients.size ?? 0 };
}

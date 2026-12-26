"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import CodeMirror, { type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { cpp } from "@codemirror/lang-cpp";
import { EditorView } from "@codemirror/view";
import { useEditor } from "@/lib/store";
import { useSim } from "@/lib/simStore";
import { getDef } from "@/parts";
import { compileSketch } from "@/lib/sim/board";
import type { CompileMsg } from "@/lib/sim/transpiler";
import { generateSketch } from "@/lib/codegen";
import { eraseBoardFlash, uploadFirmware, verifySketch, verifyNative } from "@/lib/controller";

const theme = EditorView.theme(
  {
    "&": { backgroundColor: "#0f1115", height: "100%", fontSize: "13px" },
    ".cm-gutters": { backgroundColor: "#0f1115", borderRight: "1px solid rgba(255,255,255,0.05)", color: "#52525b" },
    ".cm-activeLine": { backgroundColor: "rgba(255,255,255,0.03)" },
    ".cm-activeLineGutter": { backgroundColor: "rgba(255,255,255,0.04)" },
    ".cm-content": { fontFamily: "var(--font-geist-mono), ui-monospace, monospace" },
  },
  { dark: true },
);

const fmtBytes = (n: number) => (n >= 1024 * 1024 ? `${(n / 1048576).toFixed(2)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`);
const fmtTime = (t: number) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

interface Inspect {
  ok: boolean;
  error?: string;
  name?: string;
  env?: string;
  board?: string;
  sources?: string[];
  libs?: string[];
  readme?: string;
}

function NativeProject({ dir, env, onPick }: { dir: string; env?: string; onPick: (dir: string, env?: string) => void }) {
  const [path, setPath] = useState(dir);
  const [info, setInfo] = useState<Inspect | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [text, setText] = useState("");
  const extensions = useMemo(() => [cpp(), theme, EditorView.editable.of(false)], []);

  useEffect(() => {
    let live = true;
    if (!dir) return;
    fetch("/api/native/inspect", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dir }) })
      .then((r) => r.json())
      .then((j: Inspect) => {
        if (!live) return;
        setInfo(j);
        const main = j.sources?.find((s) => /main\.(cpp|ino)$/.test(s)) ?? j.sources?.[0] ?? null;
        setFile(main);
      })
      .catch((e) => live && setInfo({ ok: false, error: String(e) }));
    return () => {
      live = false;
    };
  }, [dir]);

  useEffect(() => {
    let live = true;
    if (!file || !dir) return;
    fetch("/api/native/file", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dir, file }) })
      .then((r) => r.json())
      .then((j: { ok: boolean; text?: string; error?: string }) => live && setText(j.ok ? (j.text ?? "") : `// ${j.error}`))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [file, dir]);

  const files = info?.sources ?? [];
  const extra = ["platformio.ini"];
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-white/5 px-3 py-1.5 text-xs">
        <span className="text-zinc-500">PlatformIO project</span>
        <input
          value={path}
          onChange={(e) => setPath(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && onPick(path.trim(), env)}
          className="min-w-0 flex-1 rounded-md border border-white/10 bg-zinc-900 px-2 py-1 font-mono text-zinc-100 outline-none focus:border-sky-500"
          placeholder="/path/to/your/platformio/project"
        />
        <button onClick={() => onPick(path.trim(), env)} className="rounded-md bg-zinc-800 px-2.5 py-1 text-zinc-200 hover:bg-zinc-700">
          Load
        </button>
        {info?.ok && (
          <span className="text-zinc-400">
            env <span className="font-mono text-zinc-200">{info.env}</span> · board <span className="font-mono text-zinc-200">{info.board}</span> · {files.length} files
          </span>
        )}
      </div>
      {info && !info.ok && <div className="px-3 py-2 text-xs text-red-300">Could not read the project: {info.error}</div>}
      <div className="flex min-h-0 flex-1">
        <div className="w-56 shrink-0 overflow-y-auto border-r border-white/5 py-1 text-xs">
          {[...extra, ...files].map((f) => (
            <button
              key={f}
              onClick={() => setFile(f)}
              className={`block w-full truncate px-3 py-0.5 text-left font-mono ${file === f ? "bg-sky-500/15 text-sky-200" : "text-zinc-400 hover:bg-white/5 hover:text-zinc-200"}`}
              title={f}
            >
              {f}
            </button>
          ))}
          {!!info?.libs?.length && <div className="mt-2 px-3 text-[10px] uppercase tracking-wider text-zinc-600">libraries: {info.libs.join(", ")}</div>}
        </div>
        <div className="min-w-0 flex-1 overflow-hidden">
          <CodeMirror value={text} height="100%" theme="dark" extensions={extensions} basicSetup={{ foldGutter: false, highlightActiveLine: false }} style={{ height: "100%" }} />
        </div>
      </div>
    </div>
  );
}

export default function CodeEditor() {
  const project = useEditor((s) => s.project);
  const activeBoard = useEditor((s) => s.activeBoard);
  const setActiveBoard = useEditor((s) => s.setActiveBoard);
  const setCode = useEditor((s) => s.setCode);
  const upload = useSim((s) => s.upload);
  const output = useSim((s) => (activeBoard ? s.output[activeBoard] : undefined));
  const status = useSim((s) => (activeBoard ? s.boardStatus[activeBoard] : undefined));
  const boards = project.parts.filter((p) => getDef(p.type)?.board);
  const board = boards.find((b) => b.id === activeBoard) ?? boards[0];
  const def = board ? getDef(board.type) : undefined;
  const code = board ? (project.code[board.id] ?? def?.board?.defaultSketch ?? "") : "";
  const fw = board ? project.firmware?.[board.id] : undefined;
  const source = board ? project.sources?.[board.id] : undefined;
  const native = source?.kind === "native";
  const [errors, setErrors] = useState<CompileMsg[]>([]);
  const cmRef = useRef<ReactCodeMirrorRef>(null);
  const outRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const busy = !!upload && (upload.phase === "compiling" || upload.phase === "uploading");
  const mine = upload && board && upload.board === board.id ? upload : null;

  useEffect(() => {
    if (board && board.id !== activeBoard) setActiveBoard(board.id);
  }, [board, activeBoard, setActiveBoard]);

  useEffect(() => {
    if (!board || !def || native) return;
    const t = setTimeout(() => {
      try {
        setErrors(compileSketch(code, def).errors);
      } catch (e) {
        setErrors([{ line: 1, col: 0, message: String(e) }]);
      }
    }, 350);
    return () => clearTimeout(t);
  }, [code, board, def, native]);

  useEffect(() => {
    if (outRef.current) outRef.current.scrollTop = outRef.current.scrollHeight;
  }, [output]);

  const extensions = useMemo(() => [cpp(), theme, EditorView.lineWrapping], []);

  const jump = (line: number) => {
    const view = cmRef.current?.view;
    if (!view) return;
    const l = view.state.doc.line(Math.max(1, Math.min(view.state.doc.lines, line)));
    view.dispatch({ selection: { anchor: l.from, head: l.to }, scrollIntoView: true });
    view.focus();
  };

  if (!board || !def) {
    return <div className="flex h-full items-center justify-center text-sm text-zinc-500">Add a microcontroller (ESP32, Arduino, Pico…) to write code for it.</div>;
  }

  const installedMatches = !native && fw && (fw.kind ?? "sketch") === "sketch" && fw.code === code;
  const fwLine = (() => {
    if (!fw) return <span className="text-zinc-500">No firmware on the board.</span>;
    const what =
      fw.kind === "native" ? (
        <>
          <span className="text-zinc-200">{fw.name ?? "native firmware"}</span> <span className="text-zinc-500">(PlatformIO · compiled C++)</span>
        </>
      ) : fw.factory ? (
        <span className="text-zinc-200">factory firmware (Blink)</span>
      ) : (
        <span className="text-zinc-200">sketch.ino</span>
      );
    return (
      <>
        <span className="text-zinc-500">On the board:</span> {what}
        <span className="text-zinc-500"> · {fmtBytes(fw.bytes)}</span>
        {fw.uploadedAt ? <span className="text-zinc-500"> · uploaded {fmtTime(fw.uploadedAt)}</span> : null}
      </>
    );
  })();

  const saveIno = () => {
    const blob = new Blob([code], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${project.name.replace(/[^\w-]+/g, "_") || "sketch"}_${def.name.split(" ")[0]}.ino`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-white/5 px-3 py-1.5">
        <select value={board.id} onChange={(e) => setActiveBoard(e.target.value)} className="rounded-md border border-white/10 bg-zinc-900 px-2 py-1 text-xs text-zinc-100 outline-none">
          {boards.map((b, i) => (
            <option key={b.id} value={b.id}>
              {getDef(b.type)?.name}
              {boards.filter((x) => x.type === b.type).length > 1 ? ` #${i + 1}` : ""}
            </option>
          ))}
        </select>
        <div className="flex overflow-hidden rounded-md border border-white/10 text-xs">
          <button onClick={() => native && useEditor.getState().setSource(board.id, null)} className={`px-2 py-1 ${!native ? "bg-zinc-700 text-white" : "bg-zinc-900 text-zinc-400 hover:text-zinc-200"}`}>
            Arduino sketch
          </button>
          <button
            onClick={() => !native && useEditor.getState().setSource(board.id, { kind: "native", dir: fw?.dir ?? "", env: fw?.env })}
            className={`px-2 py-1 ${native ? "bg-zinc-700 text-white" : "bg-zinc-900 text-zinc-400 hover:text-zinc-200"}`}
            title="Compile a real PlatformIO project (C++, FreeRTOS, libraries) with your computer's compiler"
          >
            PlatformIO project
          </button>
        </div>
        <button
          disabled={busy}
          onClick={() => (native ? verifyNative(board.id) : verifySketch(board.id))}
          className="flex items-center gap-1 rounded-full bg-teal-600 px-3 py-1 text-xs font-semibold text-white hover:bg-teal-500 disabled:opacity-40"
          title="Compile without uploading"
        >
          ✓ Verify
        </button>
        <button
          disabled={busy || (native && !source?.dir)}
          onClick={() => uploadFirmware(board.id)}
          className="flex items-center gap-1 rounded-full bg-teal-600 px-3 py-1 text-xs font-semibold text-white hover:bg-teal-500 disabled:opacity-40"
          title="Compile and install this firmware on the board (Ctrl/⌘+U)"
        >
          ➜ Upload
        </button>
        {!native && (
          <>
            <button onClick={() => fileRef.current?.click()} className="rounded-md px-2 py-1 text-xs text-zinc-300 hover:bg-white/5" title="Open an .ino sketch file">
              📂 Open .ino
            </button>
            <button onClick={saveIno} className="rounded-md px-2 py-1 text-xs text-zinc-300 hover:bg-white/5" title="Download this sketch as an .ino file">
              💾 Save .ino
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".ino,.cpp,.c,.h,.txt"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                useEditor.getState().snapshot();
                setCode(board.id, await f.text());
                e.target.value = "";
              }}
            />
          </>
        )}
        {native && (
          <button
            onClick={() => {
              if (confirm("Erase this board's flash? Its saved settings (NVS), LittleFS files and RTC memory are deleted; the firmware stays installed.")) void eraseBoardFlash(board.id);
            }}
            className="rounded-md px-2 py-1 text-xs text-zinc-300 hover:bg-white/5"
          >
            🧹 Erase flash data
          </button>
        )}
        <div className="flex-1" />
        {!native && (
          <>
            <button
              onClick={() => {
                const gen = generateSketch(useEditor.getState().project, board.id);
                if (code.trim() && code !== def.board!.defaultSketch && !confirm("Replace the current sketch with code generated from your wiring?")) return;
                useEditor.getState().snapshot();
                setCode(board.id, gen);
              }}
              className="rounded-md bg-violet-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-violet-500"
              title="Writes a sketch that uses every part wired to this board"
            >
              ✨ Generate from wiring
            </button>
            <button
              onClick={() => {
                if (!confirm("Reset this board's sketch to the default example?")) return;
                useEditor.getState().snapshot();
                setCode(board.id, def.board!.defaultSketch);
              }}
              className="rounded-md bg-zinc-800 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-700"
            >
              Reset
            </button>
          </>
        )}
      </div>
      <div className="flex items-center gap-2 border-b border-white/5 bg-zinc-950/40 px-3 py-1 text-[11px]">
        <span>{fwLine}</span>
        <span className="flex-1" />
        {!native && !installedMatches && <span className="text-amber-300">● Editor changes aren&apos;t on the board yet — press Upload to install them.</span>}
        {!native && installedMatches && <span className="text-emerald-400">✓ The board runs exactly this sketch</span>}
        {!native && (errors.length ? (
          <button onClick={() => jump(errors[0].line)} className="text-red-300 hover:text-red-200">
            ✖ {errors.length} error{errors.length > 1 ? "s" : ""} · line {errors[0].line}
          </button>
        ) : (
          <span className="text-zinc-500">syntax ✓</span>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        {native ? (
          <NativeProject dir={source?.dir ?? ""} env={source?.env} onPick={(dir, env) => useEditor.getState().setSource(board.id, { kind: "native", dir, env })} />
        ) : (
          <CodeMirror
            ref={cmRef}
            value={code}
            height="100%"
            theme="dark"
            extensions={extensions}
            onChange={(v) => setCode(board.id, v)}
            basicSetup={{ foldGutter: false, highlightActiveLine: true, autocompletion: true }}
            style={{ height: "100%" }}
          />
        )}
      </div>
      {(output?.length || mine) && (
        <div className="flex h-40 shrink-0 flex-col border-t border-white/10 bg-[#0b0d10]">
          <div className="flex items-center gap-2 px-3 py-1 text-[11px]">
            <span className="font-semibold uppercase tracking-wider text-zinc-500">Output</span>
            {mine && (
              <>
                <span className={mine.phase === "failed" ? "text-red-400" : mine.phase === "done" ? "text-emerald-400" : "text-sky-300"}>
                  {mine.phase === "compiling" ? "Compiling…" : mine.phase === "uploading" ? "Uploading…" : mine.phase === "done" ? (mine.verifyOnly ? "Done compiling" : "Done uploading") : "Failed"}
                </span>
                <div className="h-1.5 w-40 overflow-hidden rounded-full bg-zinc-800">
                  <div className={`h-full ${mine.phase === "failed" ? "bg-red-500" : "bg-teal-500"} transition-all`} style={{ width: `${Math.round(mine.progress)}%` }} />
                </div>
              </>
            )}
            {status?.state === "halted" && status.line ? <span className="text-red-400">⚠ crashed at line {status.line}: {status.message}</span> : null}
            <span className="flex-1" />
            <button onClick={() => useSim.setState({ output: { ...useSim.getState().output, [board.id]: [] } })} className="text-zinc-500 hover:text-zinc-300">
              clear
            </button>
          </div>
          <div ref={outRef} className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap px-3 pb-2 font-mono text-[11.5px] leading-[1.45]">
            {output?.map((l, i) => (
              <div
                key={i}
                onClick={() => l.line && jump(l.line)}
                className={`${l.kind === "err" ? "text-red-300" : l.kind === "ok" ? "text-emerald-300" : l.kind === "hint" ? "text-amber-200" : l.kind === "cmd" ? "text-sky-300" : "text-zinc-300"} ${l.line ? "cursor-pointer hover:underline" : ""}`}
              >
                {l.text || " "}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

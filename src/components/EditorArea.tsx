import { useEffect, useMemo, useRef, useState } from "react";
import Editor from "@monaco-editor/react";
import type { OnMount } from "@monaco-editor/react";
import { Bot, Check, ChevronLeft, ChevronRight, Circle, FileCode2, MoreHorizontal, Play, Save, SplitSquareHorizontal, Undo2, X } from "lucide-react";
import { useAppStore } from "../store";
import type { AiFileReview, OpenFile } from "../types";

export function EditorArea() {
  const { openFiles, activePath, editor, aiReviews, setActive, closeFile, updateFile, saveFile, setCommandOpen, setBottom, aiOpen, toggleAi } = useAppStore();
  const active = openFiles.find((file) => file.path === activePath);
  const [split, setSplit] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const closeAll = () => { openFiles.forEach((file) => closeFile(file.path)); setMenuOpen(false); };
  const openAgent = () => { if (!aiOpen) toggleAi(); };

  return <section className="editor-region">
    <div className="editor-tabs">
      <div className="tabs-scroll">
        {openFiles.map((file) => {
          const dirty = file.content !== file.savedContent;
          return <button key={file.path} className={`editor-tab ${activePath === file.path ? "active" : ""}`} onClick={() => setActive(file.path)}>
            <FileCode2 size={14} /><span>{file.name}</span>{dirty ? <Circle className="dirty-dot" size={8} fill="currentColor" /> : <X className="tab-close" size={13} onClick={(event) => { event.stopPropagation(); closeFile(file.path); }} />}
          </button>;
        })}
      </div>
      <div className="editor-actions">
        <button title="Open terminal to run the project" onClick={() => setBottom("terminal")}><Play size={14} /></button>
        <button title={split ? "Close split editor" : "Split editor right"} className={split ? "active" : ""} onClick={() => setSplit((value) => !value)} disabled={!active}><SplitSquareHorizontal size={15} /></button>
        <div className="editor-menu-wrap"><button title="Editor actions" onClick={() => setMenuOpen((value) => !value)}><MoreHorizontal size={15} /></button>{menuOpen && <div className="editor-menu">
          <button disabled={!active} onClick={() => { void saveFile(); setMenuOpen(false); }}><Save size={13} /> Save active file</button>
          <button disabled={!active} onClick={() => { if (active) closeFile(active.path); setMenuOpen(false); }}><X size={13} /> Close active editor</button>
          <button disabled={!openFiles.length} onClick={closeAll}><X size={13} /> Close all editors</button>
        </div>}</div>
      </div>
    </div>
    {active ? <>
      <div className="breadcrumbs"><span>{active.path.split(/[\\/]/).slice(-3).join("  ›  ")}</span><button className="editor-ai-chip" onClick={openAgent}><Bot size={12} /> Add to AI context</button></div>
      <div className={`editor-canvas ${split ? "split" : ""}`}>
        <CodeEditor file={active} reviews={aiReviews.filter((review) => review.path.replace(/\\/g, "/") === active.path.replace(/\\/g, "/"))} preferences={editor} onChange={(value) => updateFile(active.path, value)} onSave={() => saveFile(active.path)} onPalette={() => setCommandOpen(true)} />
        {split && <CodeEditor file={active} reviews={aiReviews.filter((review) => review.path.replace(/\\/g, "/") === active.path.replace(/\\/g, "/"))} preferences={editor} onChange={(value) => updateFile(active.path, value)} onSave={() => saveFile(active.path)} onPalette={() => setCommandOpen(true)} />}
      </div>
    </> : <div className="welcome-screen">
      <div className="welcome-mark"><Bot size={36} /></div>
      <h1>OpenForge</h1>
      <p>Local-first coding with your model, your API and your source code.</p>
      <div className="welcome-actions"><button onClick={() => setCommandOpen(true)}><span>Quick Open</span><kbd>Ctrl P</kbd></button><button onClick={openAgent}><span>New Agent</span><kbd>Ctrl L</kbd></button><button onClick={() => setCommandOpen(true)}><span>Command Palette</span><kbd>Ctrl Shift P</kbd></button></div>
    </div>}
  </section>;
}

function CodeEditor({ file, reviews, preferences, onChange, onSave, onPalette }: { file: OpenFile; reviews: AiFileReview[]; preferences: import("../store").EditorPreferences; onChange(value: string): void; onSave(): void; onPalette(): void }) {
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const monacoRef = useRef<Parameters<OnMount>[1] | null>(null);
  const decorationIds = useRef<string[]>([]);
  useEffect(() => {
    const editor = editorRef.current, monaco = monacoRef.current;
    if (!editor || !monaco) return;
    const decorations = reviews.flatMap((review) => review.hunks.filter((hunk) => hunk.status === "pending").map((hunk) => {
      const startLineNumber = Math.max(1, hunk.afterStart + 1), endLineNumber = Math.max(startLineNumber, hunk.afterEnd);
      const deletion = hunk.afterStart === hunk.afterEnd && hunk.beforeStart !== hunk.beforeEnd;
      return { range: new monaco.Range(startLineNumber, 1, endLineNumber, 1), options: { isWholeLine: true, className: deletion ? "ai-edit-deleted-line" : "ai-edit-added-line", linesDecorationsClassName: deletion ? "ai-edit-deleted-gutter" : "ai-edit-added-gutter", overviewRuler: { color: deletion ? "#f48771" : "#73c991", position: monaco.editor.OverviewRulerLane.Left } } };
    }));
    decorationIds.current = editor.deltaDecorations(decorationIds.current, decorations);
    return () => { if (!editor.getModel()?.isDisposed()) decorationIds.current = editor.deltaDecorations(decorationIds.current, []); };
  }, [reviews]);
  return <div className="editor-pane"><AiReviewBar reviews={reviews} /><div className="editor-monaco"><Editor path={file.path} language={file.language} value={file.content} theme="vs-dark" onChange={(value) => onChange(value ?? "")} onMount={(editor, monaco) => {
    editorRef.current = editor; monacoRef.current = monaco;
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, async () => { if (preferences.formatOnSave) await editor.getAction("editor.action.formatDocument")?.run(); onSave(); });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyP, onPalette);
  }} options={{
    fontFamily: preferences.fontFamily, fontSize: preferences.fontSize, lineHeight: Math.round(preferences.fontSize * 1.6), tabSize: preferences.tabSize,
    minimap: { enabled: preferences.minimap, scale: 1 }, smoothScrolling: true, cursorSmoothCaretAnimation: "on", padding: { top: 12 },
    renderLineHighlight: "all", bracketPairColorization: { enabled: true }, guides: { bracketPairs: true, indentation: true },
    automaticLayout: true, stickyScroll: { enabled: preferences.stickyScroll }, wordWrap: "off"
  }} /></div></div>;
}

function AiReviewBar({ reviews }: { reviews: AiFileReview[] }) {
  const resolveAiHunk = useAppStore((state) => state.resolveAiHunk);
  const pending = useMemo(() => reviews.flatMap((review) => review.hunks.filter((hunk) => hunk.status === "pending").map((hunk) => ({ review, hunk }))), [reviews]);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => setIndex((value) => Math.min(value, Math.max(0, pending.length - 1))), [pending.length]);
  if (!pending.length) return null;
  const current = pending[index];
  const resolve = async (action: "keep" | "undo") => { setError(""); try { await resolveAiHunk(current.review.id, current.hunk.id, action); } catch (reason) { setError(String(reason)); } };
  const resolveAll = async (action: "keep" | "undo") => { setError(""); try { for (const item of pending) await resolveAiHunk(item.review.id, item.hunk.id, action); } catch (reason) { setError(String(reason)); } };
  return <div className="ai-review-bar"><div><span className="ai-review-dot" /><strong>AI edit</strong><span>{index + 1} of {pending.length}</span><span>lines {current.hunk.afterStart + 1}–{Math.max(current.hunk.afterStart + 1, current.hunk.afterEnd)}</span></div><div><button title="Previous change" disabled={index === 0} onClick={() => setIndex((value) => value - 1)}><ChevronLeft size={13} /></button><button title="Next change" disabled={index === pending.length - 1} onClick={() => setIndex((value) => value + 1)}><ChevronRight size={13} /></button><button className="review-keep" onClick={() => void resolve("keep")}><Check size={12} /> Keep</button><button className="review-undo" onClick={() => void resolve("undo")}><Undo2 size={12} /> Undo</button><button onClick={() => void resolveAll("keep")}>Keep all</button><button onClick={() => void resolveAll("undo")}>Undo all</button></div>{error && <span className="ai-review-error">{error}</span>}</div>;
}

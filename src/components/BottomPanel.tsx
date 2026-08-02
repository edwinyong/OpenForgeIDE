import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { Maximize2, Minimize2, Plus, Trash2, X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { closeTerminal, createTerminal, listenTerminal, terminalResize, terminalWrite } from "../lib/bridge";
import { useAppStore } from "../store";

function TerminalView({ visible }: { visible: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const root = useAppStore((state) => state.workspaceRoot);
  const [sessionId, setSessionId] = useState<string | null>(null);
  useEffect(() => {
    if (!host.current) return;
    const terminal = new Terminal({ fontFamily: "JetBrains Mono, Cascadia Code, monospace", fontSize: 12, lineHeight: 1.25, cursorBlink: true, theme: { background: "#0c0c0f", foreground: "#d9d9df", cursor: "#a78bfa", selectionBackground: "#3b3261" } });
    const fit = new FitAddon(); terminal.loadAddon(fit); terminal.open(host.current);
    let disposed = false; let fitFrame = 0;
    const fitWhenReady = () => {
      cancelAnimationFrame(fitFrame);
      fitFrame = requestAnimationFrame(() => {
        if (disposed || !host.current?.offsetParent || !host.current.clientWidth || !host.current.clientHeight) return;
        try { fit.fit(); } catch { /* xterm renderer can be between mount and dimensions initialization */ }
      });
    };
    fitWhenReady();
    let sid = ""; let unlisten: (() => void) | undefined;
    createTerminal(root || ".").then(async (id) => {
      sid = id; setSessionId(id);
      if (id === "browser-demo") terminal.writeln("\x1b[1;35mOpenForge browser preview\x1b[0m\r\nNative PTY is active in desktop builds.\r\n\r\n$ ");
      unlisten = await listenTerminal((event) => { if (event.sessionId === id) terminal.write(event.data); });
      await terminalResize(id, terminal.cols, terminal.rows);
    }).catch((error) => terminal.writeln(`\r\nTerminal error: ${String(error)}`));
    terminal.onData((data) => { if (sid === "browser-demo") { if (data === "\r") terminal.write("\r\n$ "); else terminal.write(data); } else if (sid) void terminalWrite(sid, data); });
    terminal.onResize(({ cols, rows }) => { if (sid) void terminalResize(sid, cols, rows); });
    const observer = new ResizeObserver(fitWhenReady); observer.observe(host.current);
    return () => { disposed = true; cancelAnimationFrame(fitFrame); observer.disconnect(); unlisten?.(); terminal.dispose(); if (sid && sid !== "browser-demo") void closeTerminal(sid); };
  }, [root]);
  return <div className={`terminal-pane ${visible ? "active" : ""}`}><div className="terminal-host" ref={host} data-session={sessionId ?? "starting"} /></div>;
}

export function BottomPanel() {
  const { bottomView, setBottom, toggleBottom, bottomMaximized, toggleBottomMaximized } = useAppStore(useShallow(({ bottomView, setBottom, toggleBottom, bottomMaximized, toggleBottomMaximized }) => ({ bottomView, setBottom, toggleBottom, bottomMaximized, toggleBottomMaximized })));
  const [terminals, setTerminals] = useState([1]);
  const [activeTerminal, setActiveTerminal] = useState(1);
  const nextTerminal = useRef(2);
  const addTerminal = () => { const id = nextTerminal.current++; setTerminals((items) => [...items, id]); setActiveTerminal(id); setBottom("terminal"); };
  const removeTerminal = () => {
    setTerminals((items) => {
      const remaining = items.filter((id) => id !== activeTerminal);
      if (remaining.length) { setActiveTerminal(remaining.at(-1)!); return remaining; }
      const replacement = nextTerminal.current++; setActiveTerminal(replacement); return [replacement];
    });
  };
  return <section className="bottom-panel">
    <div className="bottom-tabs"><div>{(["terminal", "problems", "output"] as const).map((tab) => <button key={tab} className={bottomView === tab ? "active" : ""} onClick={() => setBottom(tab)}>{tab}</button>)}</div><div>
      {bottomView === "terminal" && <><button title="New terminal" onClick={addTerminal}><Plus size={14} /></button><button title="Kill active terminal" onClick={removeTerminal}><Trash2 size={14} /></button></>}
      <button title={bottomMaximized ? "Restore panel" : "Maximize panel"} onClick={toggleBottomMaximized}>{bottomMaximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button><button title="Close panel" onClick={toggleBottom}><X size={14} /></button>
    </div></div>
    <div className="bottom-content">
      {bottomView === "terminal" && <><div className="terminal-tabs">{terminals.map((id, index) => <button key={id} className={activeTerminal === id ? "active" : ""} onClick={() => setActiveTerminal(id)}>powershell {index + 1}</button>)}</div><div className="terminal-stack">{terminals.map((id) => <TerminalView key={id} visible={activeTerminal === id} />)}</div></>}
      {bottomView === "problems" && <div className="panel-placeholder"><span className="problem-count">0</span>No problems have been detected in the workspace.</div>}
      {bottomView === "output" && <pre className="output-log">[OpenForge] Workbench initialized\n[Indexer] Waiting for workspace\n[AI] Provider: local OpenAI-compatible endpoint</pre>}
    </div>
  </section>;
}

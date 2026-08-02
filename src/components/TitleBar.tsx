import { Bot, Command, Minus, PanelLeft, PanelRight, Search, Square, X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "../store";
import { windowAction } from "../lib/bridge";

export function TitleBar() {
  const { workspaceRoot, toggleSidebar, toggleAi, setCommandOpen } = useAppStore(useShallow(({ workspaceRoot, toggleSidebar, toggleAi, setCommandOpen }) => ({ workspaceRoot, toggleSidebar, toggleAi, setCommandOpen })));
  const title = workspaceRoot.split(/[\\/]/).pop() || "OpenForge";
  return (
    <header className="titlebar" data-tauri-drag-region onDoubleClick={() => void windowAction("maximize")}>
      <div className="titlebar-left">
        <button className="icon-button app-mark" aria-label="Open command palette" onClick={() => setCommandOpen(true)}><Bot size={16} /></button>
        <button className="icon-button" onClick={toggleSidebar} aria-label="Toggle sidebar"><PanelLeft size={16} /></button>
      </div>
      <button className="command-center" onClick={() => setCommandOpen(true)}>
        <Search size={14} />
        <span>{title}</span>
        <kbd><Command size={11} />K</kbd>
      </button>
      <div className="titlebar-actions">
        <button className="icon-button" onClick={toggleAi} aria-label="Toggle AI panel"><PanelRight size={16} /></button>
        <button className="window-button" aria-label="Minimize" onClick={() => void windowAction("minimize")}><Minus size={14} /></button>
        <button className="window-button" aria-label="Maximize" onClick={() => void windowAction("maximize")}><Square size={12} /></button>
        <button className="window-button danger" aria-label="Close" onClick={() => void windowAction("close")}><X size={14} /></button>
      </div>
    </header>
  );
}

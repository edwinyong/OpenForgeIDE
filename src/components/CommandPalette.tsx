import { useEffect, useState } from "react";
import { Bot, File, FolderOpen, GitBranch, Save, Search, Settings, Terminal } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { chooseWorkspace, findFiles, openWorkspace, type FileSearchHit } from "../lib/bridge";
import { useAppStore } from "../store";

export function CommandPalette() {
  const { commandOpen, setCommandOpen, setWorkspace, workspaceRoot, openFile, setSettingsOpen, setBottom, setAiMode, setActivity, aiOpen, toggleAi, saveAll } = useAppStore(useShallow(({ commandOpen, setCommandOpen, setWorkspace, workspaceRoot, openFile, setSettingsOpen, setBottom, setAiMode, setActivity, aiOpen, toggleAi, saveAll }) => ({ commandOpen, setCommandOpen, setWorkspace, workspaceRoot, openFile, setSettingsOpen, setBottom, setAiMode, setActivity, aiOpen, toggleAi, saveAll })));
  const [query, setQuery] = useState("");
  const [files, setFiles] = useState<FileSearchHit[]>([]);
  useEffect(() => { if (!commandOpen) setQuery(""); }, [commandOpen]);
  useEffect(() => {
    if (!commandOpen) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setCommandOpen(false); };
    window.addEventListener("keydown", close); return () => window.removeEventListener("keydown", close);
  }, [commandOpen, setCommandOpen]);
  useEffect(() => {
    if (!commandOpen || !workspaceRoot || !query.trim()) { setFiles([]); return; }
    const timer = setTimeout(() => void findFiles(workspaceRoot, query, 30).then(setFiles).catch(() => setFiles([])), 60);
    return () => clearTimeout(timer);
  }, [commandOpen, query, workspaceRoot]);
  if (!commandOpen) return null;
  const openFolder = async () => { const root = await chooseWorkspace(); if (!root) return; const tree = await openWorkspace(root); if (setWorkspace(root, tree)) setCommandOpen(false); };
  const commands = [
    { label: "Open Folder…", icon: FolderOpen, run: openFolder },
    { label: "New AI Agent", icon: Bot, run: () => { setAiMode("agent"); if (!aiOpen) toggleAi(); setCommandOpen(false); } },
    { label: "Focus Terminal", icon: Terminal, run: () => { setBottom("terminal"); setCommandOpen(false); } },
    { label: "Source Control", icon: GitBranch, run: () => { setActivity("git"); setCommandOpen(false); } },
    { label: "Save All", icon: Save, run: async () => { await saveAll(); setCommandOpen(false); } },
    { label: "Preferences: Open Settings", icon: Settings, run: () => { setSettingsOpen(true); setCommandOpen(false); } }
  ];
  const filteredCommands = commands.filter((command) => command.label.toLowerCase().includes(query.toLowerCase()));
  return <div className="modal-backdrop" onMouseDown={() => setCommandOpen(false)}><div className="command-palette" onMouseDown={(e) => e.stopPropagation()}>
    <div className="palette-input"><Search size={17} /><input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search files or type a command" /><kbd>Esc</kbd></div>
    <div className="palette-list"><div className="palette-section">COMMANDS</div>{filteredCommands.map(({ label, icon: Icon, run }) => <button key={label} onClick={() => void run()}><Icon size={16} /><span>{label}</span></button>)}{files.length > 0 && <div className="palette-section">FILES</div>}{files.map((file) => <button key={file.path} onClick={() => { void openFile(file.path, file.relativePath.split("/").pop() || file.relativePath); setCommandOpen(false); }}><File size={16} /><span>{file.relativePath}</span></button>)}</div>
  </div></div>;
}

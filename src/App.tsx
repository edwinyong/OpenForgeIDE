import { useEffect } from "react";
import { ActivityBar } from "./components/ActivityBar";
import { AiPanel } from "./components/AiPanel";
import { BottomPanel } from "./components/BottomPanel";
import { CommandPalette } from "./components/CommandPalette";
import { EditorArea } from "./components/EditorArea";
import { SettingsModal } from "./components/SettingsModal";
import { Sidebar } from "./components/Sidebar";
import { StatusBar } from "./components/StatusBar";
import { TitleBar } from "./components/TitleBar";
import { chooseWorkspace, openWorkspace } from "./lib/bridge";
import { useAppStore } from "./store";

export default function App() {
  const { sidebarOpen, aiOpen, bottomOpen, bottomMaximized, activePath, workbench, setCommandOpen, setWorkspace, saveFile, saveAll, closeFile, toggleAi, toggleBottom, toggleSidebar, setActivity, setSettingsOpen } = useAppStore();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      if (mod && (event.key.toLowerCase() === "p" || event.key.toLowerCase() === "k")) { event.preventDefault(); setCommandOpen(true); }
      if (mod && event.shiftKey && event.key.toLowerCase() === "s") { event.preventDefault(); void saveAll(); }
      else if (mod && event.key.toLowerCase() === "s") { event.preventDefault(); void saveFile(); }
      if (mod && event.key.toLowerCase() === "l") { event.preventDefault(); if (!aiOpen) toggleAi(); }
      if (mod && event.key === "`") { event.preventDefault(); if (!bottomOpen) toggleBottom(); }
      if (mod && event.key.toLowerCase() === "j") { event.preventDefault(); toggleBottom(); }
      if (mod && event.key.toLowerCase() === "b") { event.preventDefault(); toggleSidebar(); }
      if (mod && event.key.toLowerCase() === "w" && activePath) { event.preventDefault(); closeFile(activePath); }
      if (mod && event.shiftKey && event.key.toLowerCase() === "e") { event.preventDefault(); setActivity("explorer"); }
      if (mod && event.shiftKey && event.key.toLowerCase() === "f") { event.preventDefault(); setActivity("search"); }
      if (mod && event.key === ",") { event.preventDefault(); setSettingsOpen(true); }
    };
    window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey);
  }, [activePath, aiOpen, bottomOpen, closeFile, saveAll, saveFile, setActivity, setCommandOpen, setSettingsOpen, toggleAi, toggleBottom, toggleSidebar]);

  useEffect(() => {
    // Browser preview opens the included demo workspace. Native Tauri starts empty.
    if (!("__TAURI_INTERNALS__" in window) && !window.openforge) {
      chooseWorkspace().then(async (root) => { if (root) setWorkspace(root, await openWorkspace(root)); });
    }
  }, [setWorkspace]);

  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window) && !window.openforge) return;
    if (!workbench.restoreWorkspace) return;
    let root: string | null = null;
    try { root = JSON.parse(localStorage.getItem("openforge.lastWorkspace") ?? "null"); } catch { /* ignore invalid saved state */ }
    if (root) void openWorkspace(root).then((tree) => setWorkspace(root, tree)).catch(() => localStorage.removeItem("openforge.lastWorkspace"));
  }, [setWorkspace, workbench.restoreWorkspace]);

  useEffect(() => {
    if (!workbench.confirmBeforeClose) return;
    const confirmClose = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", confirmClose); return () => window.removeEventListener("beforeunload", confirmClose);
  }, [workbench.confirmBeforeClose]);

  return <div className={`app-shell ${sidebarOpen ? "with-sidebar" : ""} ${aiOpen ? "with-ai" : ""} ${bottomOpen ? "with-bottom" : ""} ${bottomMaximized ? "bottom-maximized" : ""}`}>
    <TitleBar />
    <ActivityBar />
    {sidebarOpen && <Sidebar />}
    <main className="center-stack"><EditorArea />{bottomOpen && <BottomPanel />}</main>
    {aiOpen && <AiPanel />}
    <StatusBar />
    <CommandPalette />
    <SettingsModal />
  </div>;
}

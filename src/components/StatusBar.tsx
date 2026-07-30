import { Braces, Check, GitBranch, Radio, Sparkles } from "lucide-react";
import { useAppStore } from "../store";

export function StatusBar() {
  const active = useAppStore((s) => s.openFiles.find((file) => file.path === s.activePath));
  const provider = useAppStore((s) => s.provider);
  const setActivity = useAppStore((s) => s.setActivity);
  const setBottom = useAppStore((s) => s.setBottom);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  return <footer className="statusbar"><div><button onClick={() => setActivity("git")}><GitBranch size={13} /> Source control</button><button onClick={() => setBottom("problems")}><Radio size={12} /> 0</button><button onClick={() => setBottom("output")}><Check size={13} /> Ready</button></div><div><span>Ln 1, Col 1</span><span>Spaces: 2</span><span>UTF-8</span><span><Braces size={13} /> {active?.language ?? "Plain Text"}</span><button onClick={() => setSettingsOpen(true)}><Sparkles size={13} /> {provider.model}</button></div></footer>;
}

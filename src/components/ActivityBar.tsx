import { Bot, Boxes, Files, GitBranch, Github, Search, Settings } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "../store";
import type { ActivityView } from "../types";

const items: Array<{ id: ActivityView; label: string; icon: typeof Files }> = [
  { id: "explorer", label: "Explorer", icon: Files },
  { id: "search", label: "Search", icon: Search },
  { id: "git", label: "Source Control", icon: GitBranch },
  { id: "github", label: "GitHub", icon: Github },
  { id: "extensions", label: "Extensions", icon: Boxes }
];

export function ActivityBar() {
  const { activity, setActivity, setSettingsOpen, toggleAi } = useAppStore(useShallow(({ activity, setActivity, setSettingsOpen, toggleAi }) => ({ activity, setActivity, setSettingsOpen, toggleAi })));
  return (
    <nav className="activitybar" aria-label="Primary">
      <div>
        {items.map(({ id, label, icon: Icon }) => (
          <button key={id} className={`activity-item ${activity === id ? "active" : ""}`} onClick={() => setActivity(id)} title={label}>
            <Icon size={22} strokeWidth={1.65} />
          </button>
        ))}
      </div>
      <div>
        <button className="activity-item ai-pulse" title="Toggle AI Agent" onClick={toggleAi}><Bot size={22} strokeWidth={1.65} /></button>
        <button className="activity-item" title="Settings" onClick={() => setSettingsOpen(true)}><Settings size={22} strokeWidth={1.65} /></button>
      </div>
    </nav>
  );
}

import type { FileNode } from "../types";

export const demoRoot = "/demo/openforge";

export const demoTree: FileNode = {
  name: "openforge",
  path: demoRoot,
  relativePath: "",
  isDirectory: true,
  children: [
    {
      name: "src",
      path: `${demoRoot}/src`,
      relativePath: "src",
      isDirectory: true,
      children: [
        { name: "App.tsx", path: `${demoRoot}/src/App.tsx`, relativePath: "src/App.tsx", isDirectory: false },
        { name: "agent.ts", path: `${demoRoot}/src/agent.ts`, relativePath: "src/agent.ts", isDirectory: false },
        { name: "styles.css", path: `${demoRoot}/src/styles.css`, relativePath: "src/styles.css", isDirectory: false }
      ]
    },
    { name: "README.md", path: `${demoRoot}/README.md`, relativePath: "README.md", isDirectory: false },
    { name: "package.json", path: `${demoRoot}/package.json`, relativePath: "package.json", isDirectory: false }
  ]
};

export const demoFiles: Record<string, string> = {
  [`${demoRoot}/src/App.tsx`]: `import { useMemo, useState } from "react";\n\nexport default function App() {\n  const [mode, setMode] = useState<"ask" | "agent">("agent");\n  const title = useMemo(() => mode === "agent" ? "Build with context" : "Ask the codebase", [mode]);\n\n  return (\n    <main className="workspace">\n      <header>{title}</header>\n      <button onClick={() => setMode(mode === "agent" ? "ask" : "agent")}>\n        Switch mode\n      </button>\n    </main>\n  );\n}\n`,
  [`${demoRoot}/src/agent.ts`]: `export type AgentState = "idle" | "planning" | "running" | "review";\n\nexport function nextState(state: AgentState): AgentState {\n  if (state === "idle") return "planning";\n  if (state === "planning") return "running";\n  if (state === "running") return "review";\n  return "idle";\n}\n`,
  [`${demoRoot}/src/styles.css`]: `.workspace {\n  min-height: 100vh;\n  background: #101014;\n  color: #f4f4f5;\n}\n`,
  [`${demoRoot}/README.md`]: `# OpenForge IDE\n\nA local-first AI coding environment built with Tauri, Rust, React and Monaco.\n`,
  [`${demoRoot}/package.json`]: `{"name":"openforge-demo","private":true,"scripts":{"dev":"vite"}}`
};

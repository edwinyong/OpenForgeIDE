import { create } from "zustand";
import type { ActivityView, AiFileReview, AiMode, BottomView, FileNode, OpenFile, ProviderSettings } from "./types";
import { getGitStatus, openWorkspace, readTextFile, writeTextFile } from "./lib/bridge";
import { composeReview } from "./lib/diff";

function languageFromPath(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase();
  return ({ ts: "typescript", tsx: "typescript", js: "javascript", jsx: "javascript", rs: "rust", py: "python", json: "json", css: "css", md: "markdown", html: "html", yml: "yaml", yaml: "yaml" } as Record<string, string>)[ext ?? ""] ?? "plaintext";
}

export interface EditorPreferences { fontFamily: string; fontSize: number; tabSize: number; minimap: boolean; stickyScroll: boolean; formatOnSave: boolean }
export interface WorkbenchPreferences { restoreWorkspace: boolean; confirmBeforeClose: boolean }
export interface AgentPreferences { approveWrites: boolean; approveCommands: boolean; checkpoints: boolean; maxIterations: number }

const defaults = {
  editor: { fontFamily: "JetBrains Mono, Cascadia Code, monospace", fontSize: 13, tabSize: 2, minimap: true, stickyScroll: true, formatOnSave: false } satisfies EditorPreferences,
  workbench: { restoreWorkspace: true, confirmBeforeClose: true } satisfies WorkbenchPreferences,
  agent: { approveWrites: true, approveCommands: true, checkpoints: true, maxIterations: 25 } satisfies AgentPreferences
};
function loadPreference<T>(key: string, fallback: T): T { try { return { ...fallback, ...JSON.parse(localStorage.getItem(key) ?? "{}") }; } catch { return fallback; } }
function loadList<T>(key: string): T[] { try { const value = JSON.parse(localStorage.getItem(key) ?? "[]"); return Array.isArray(value) ? value : []; } catch { return []; } }
function savePreference(key: string, value: unknown) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage is optional */ } }

interface AppState {
  workspaceRoot: string;
  workspaceTree: FileNode | null;
  openFiles: OpenFile[];
  activePath: string | null;
  activity: ActivityView;
  bottomView: BottomView;
  bottomOpen: boolean;
  bottomMaximized: boolean;
  aiOpen: boolean;
  sidebarOpen: boolean;
  commandOpen: boolean;
  settingsOpen: boolean;
  aiMode: AiMode;
  provider: ProviderSettings;
  providerProfiles: ProviderSettings[];
  editor: EditorPreferences;
  workbench: WorkbenchPreferences;
  agent: AgentPreferences;
  gitStatus: Record<string, string>;
  aiReviews: AiFileReview[];
  setWorkspace(root: string, tree: FileNode): void;
  openFile(path: string, name: string): Promise<void>;
  closeFile(path: string): void;
  setActive(path: string): void;
  updateFile(path: string, content: string): void;
  saveFile(path?: string): Promise<void>;
  saveAll(): Promise<void>;
  refreshWorkspace(): Promise<void>;
  refreshGitStatus(): Promise<void>;
  addAiReviews(reviews: AiFileReview[]): void;
  resolveAiHunk(reviewId: string, hunkId: string, action: "keep" | "undo"): Promise<void>;
  clearAiReviews(messageId: string): void;
  reloadWorkspacePaths(paths: string[]): Promise<void>;
  setActivity(view: ActivityView): void;
  setBottom(view: BottomView): void;
  toggleBottom(): void;
  toggleBottomMaximized(): void;
  toggleAi(): void;
  toggleSidebar(): void;
  setCommandOpen(value: boolean): void;
  setSettingsOpen(value: boolean): void;
  setAiMode(mode: AiMode): void;
  updateProvider(patch: Partial<ProviderSettings>): void;
  saveProviderProfile(): void;
  selectProviderProfile(providerId: string): void;
  removeProviderProfile(providerId: string): void;
  updateEditor(patch: Partial<EditorPreferences>): void;
  updateWorkbench(patch: Partial<WorkbenchPreferences>): void;
  updateAgent(patch: Partial<AgentPreferences>): void;
}

export const useAppStore = create<AppState>((set, get) => ({
  workspaceRoot: "",
  workspaceTree: null,
  openFiles: [],
  activePath: null,
  activity: "explorer",
  bottomView: "terminal",
  bottomOpen: true,
  bottomMaximized: false,
  aiOpen: true,
  sidebarOpen: true,
  commandOpen: false,
  settingsOpen: false,
  aiMode: "agent",
  provider: loadPreference("openforge.provider", {
    providerId: "local-openai-compatible",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen2.5-coder:7b",
    embeddingModel: "nomic-embed-text",
    apiKeyDraft: "",
    localOnly: true,
    temperature: 0.2,
    maxTokens: 8192
  }),
  providerProfiles: loadList<ProviderSettings>("openforge.providers"),
  editor: loadPreference("openforge.editor", defaults.editor),
  workbench: loadPreference("openforge.workbench", defaults.workbench),
  agent: loadPreference("openforge.agent", defaults.agent),
  gitStatus: {},
  aiReviews: [],
  setWorkspace: (workspaceRoot, workspaceTree) => { savePreference("openforge.lastWorkspace", workspaceRoot); set({ workspaceRoot, workspaceTree, openFiles: [], activePath: null, gitStatus: {}, aiReviews: [] }); void get().refreshGitStatus(); },
  openFile: async (path, name) => {
    const existing = get().openFiles.find((file) => file.path === path);
    if (existing) return set({ activePath: path });
    const content = await readTextFile(get().workspaceRoot, path);
    const file: OpenFile = { path, name, language: languageFromPath(path), content, savedContent: content };
    set((state) => ({ openFiles: [...state.openFiles, file], activePath: path }));
  },
  closeFile: (path) => set((state) => {
    const index = state.openFiles.findIndex((file) => file.path === path);
    const next = state.openFiles.filter((file) => file.path !== path);
    const activePath = state.activePath === path ? next[Math.max(0, index - 1)]?.path ?? null : state.activePath;
    return { openFiles: next, activePath };
  }),
  setActive: (activePath) => set({ activePath }),
  updateFile: (path, content) => set((state) => ({
    openFiles: state.openFiles.map((file) => file.path === path ? { ...file, content } : file)
  })),
  saveFile: async (path) => {
    const target = get().openFiles.find((file) => file.path === (path ?? get().activePath));
    if (!target) return;
    await writeTextFile(get().workspaceRoot, target.path, target.content);
    set((state) => ({ openFiles: state.openFiles.map((file) => file.path === target.path ? { ...file, savedContent: file.content } : file) }));
    void get().refreshGitStatus();
  },
  saveAll: async () => {
    for (const file of get().openFiles.filter((item) => item.content !== item.savedContent)) {
      await writeTextFile(get().workspaceRoot, file.path, file.content);
    }
    set((state) => ({ openFiles: state.openFiles.map((file) => ({ ...file, savedContent: file.content })) }));
    void get().refreshGitStatus();
  },
  refreshWorkspace: async () => {
    const root = get().workspaceRoot;
    if (root) set({ workspaceTree: await openWorkspace(root) });
  },
  refreshGitStatus: async () => {
    const root = get().workspaceRoot;
    if (!root) return set({ gitStatus: {} });
    try { set({ gitStatus: Object.fromEntries((await getGitStatus(root)).map((file) => [file.path.replace(/\\/g, "/"), file.status])) }); }
    catch { set({ gitStatus: {} }); }
  },
  addAiReviews: (reviews) => set((state) => ({ aiReviews: [...state.aiReviews, ...reviews] })),
  resolveAiHunk: async (reviewId, hunkId, action) => {
    const review = get().aiReviews.find((item) => item.id === reviewId);
    if (!review) return;
    const currentFile = get().openFiles.find((file) => file.path === review.path);
    const current = currentFile?.content ?? await readTextFile(get().workspaceRoot, review.path);
    if (current !== review.current) throw new Error("This file changed after the AI edit. Save or revert your newer work before resolving this hunk.");
    const hunks = review.hunks.map((hunk) => hunk.id === hunkId ? { ...hunk, status: action === "keep" ? "kept" as const : "undone" as const } : hunk);
    const next = composeReview(review, hunks);
    if (next !== current) await writeTextFile(get().workspaceRoot, review.path, next);
    set((state) => ({
      aiReviews: state.aiReviews.map((item) => item.id === reviewId ? { ...item, current: next, hunks } : item),
      openFiles: state.openFiles.map((file) => file.path === review.path ? { ...file, content: next, savedContent: next } : file)
    }));
    void get().refreshGitStatus();
  },
  clearAiReviews: (messageId) => set((state) => ({ aiReviews: state.aiReviews.filter((review) => review.messageId !== messageId) })),
  reloadWorkspacePaths: async (paths) => {
    const root = get().workspaceRoot;
    const normalized = new Set(paths.map((path) => path.replace(/\\/g, "/")));
    const nextFiles: OpenFile[] = [];
    for (const file of get().openFiles) {
      const relative = file.path.replace(/\\/g, "/").replace(`${root.replace(/\\/g, "/")}/`, "");
      if (!normalized.has(relative)) { nextFiles.push(file); continue; }
      try { const content = await readTextFile(root, file.path); nextFiles.push({ ...file, content, savedContent: content }); } catch { /* deleted files close */ }
    }
    set({ openFiles: nextFiles, activePath: nextFiles.some((file) => file.path === get().activePath) ? get().activePath : nextFiles.at(-1)?.path ?? null });
    await get().refreshWorkspace();
    await get().refreshGitStatus();
  },
  setActivity: (activity) => set({ activity, sidebarOpen: true }),
  setBottom: (bottomView) => set({ bottomView, bottomOpen: true }),
  toggleBottom: () => set((state) => ({ bottomOpen: !state.bottomOpen })),
  toggleBottomMaximized: () => set((state) => ({ bottomMaximized: !state.bottomMaximized, bottomOpen: true })),
  toggleAi: () => set((state) => ({ aiOpen: !state.aiOpen })),
  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
  setCommandOpen: (commandOpen) => set({ commandOpen }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setAiMode: (aiMode) => set({ aiMode }),
  updateProvider: (patch) => set((state) => { const provider = { ...state.provider, ...patch }; savePreference("openforge.provider", { ...provider, apiKeyDraft: "" }); return { provider }; }),
  saveProviderProfile: () => set((state) => {
    const profile = { ...state.provider, apiKeyDraft: "" };
    const providerProfiles = [...state.providerProfiles.filter((item) => item.providerId !== profile.providerId), profile];
    savePreference("openforge.providers", providerProfiles);
    return { providerProfiles };
  }),
  selectProviderProfile: (providerId) => set((state) => {
    const provider = state.providerProfiles.find((item) => item.providerId === providerId);
    if (!provider) return {};
    const selected = { ...provider, apiKeyDraft: "" };
    savePreference("openforge.provider", selected);
    return { provider: selected };
  }),
  removeProviderProfile: (providerId) => set((state) => {
    const providerProfiles = state.providerProfiles.filter((item) => item.providerId !== providerId);
    savePreference("openforge.providers", providerProfiles);
    return { providerProfiles };
  }),
  updateEditor: (patch) => set((state) => { const editor = { ...state.editor, ...patch }; savePreference("openforge.editor", editor); return { editor }; }),
  updateWorkbench: (patch) => set((state) => { const workbench = { ...state.workbench, ...patch }; savePreference("openforge.workbench", workbench); return { workbench }; }),
  updateAgent: (patch) => set((state) => { const agent = { ...state.agent, ...patch }; savePreference("openforge.agent", agent); return { agent }; })
}));

import { create } from "zustand";
import type { ActivityView, AiFileReview, AiMode, BottomView, EditorGroup, EditorGroupId, EditorLayoutNode, EditorSplitOrientation, EditorTab, FileNode, OpenFile, ProviderSettings } from "./types";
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

let editorIdSequence = 0;
function nextEditorId(prefix: "group" | "split"): string { editorIdSequence += 1; return `editor-${prefix}-${editorIdSequence}`; }
function textTabId(path: string): string { return `text:${path}`; }
function createTextTab(path: string): EditorTab { return { id: textTabId(path), kind: "text", resourcePath: path, pinned: true }; }
function createInitialEditorState() {
  const id = nextEditorId("group");
  const group: EditorGroup = { id, tabs: [], activeTabId: null };
  return {
    editorGroups: { [id]: group } as Record<EditorGroupId, EditorGroup>,
    editorLayout: { kind: "group", groupId: id } as EditorLayoutNode,
    activeGroupId: id,
    activePath: null as string | null
  };
}

export function canonicalEditorPath(path: string): string {
  const slashed = path.replace(/\\/g, "/");
  const drive = /^([a-zA-Z]):(?:\/|$)/.exec(slashed)?.[1];
  const unc = !drive && slashed.startsWith("//");
  const absolute = Boolean(drive) || slashed.startsWith("/");
  const remainder = drive ? slashed.slice(2).replace(/^\/+/, "") : unc ? slashed.slice(2) : absolute ? slashed.slice(1) : slashed;
  const segments: string[] = [];
  for (const segment of remainder.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (segments.length && segments.at(-1) !== "..") segments.pop();
      else if (!absolute) segments.push(segment);
    } else {
      segments.push(segment);
    }
  }
  const normalized = drive
    ? `${drive}:/${segments.join("/")}`
    : unc
      ? `//${segments.join("/")}`
      : absolute
        ? `/${segments.join("/")}`
        : segments.join("/");
  return drive ? normalized.toLowerCase() : normalized;
}

const fileOperationQueues = new Map<string, Promise<unknown>>();
async function runFileOperation<T>(root: string, path: string, operation: () => Promise<T>): Promise<T> {
  const key = `${canonicalEditorPath(root)}\u0000${canonicalEditorPath(path)}`;
  const previous = fileOperationQueues.get(key) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(operation);
  fileOperationQueues.set(key, current);
  try {
    return await current;
  } finally {
    if (fileOperationQueues.get(key) === current) fileOperationQueues.delete(key);
  }
}
async function writeFileSnapshot(root: string, path: string, content: string): Promise<void> {
  await runFileOperation(root, path, () => writeTextFile(root, path, content));
}
function activePathFor(groups: Record<EditorGroupId, EditorGroup>, groupId: EditorGroupId): string | null {
  const group = groups[groupId];
  return group?.tabs.find((tab) => tab.id === group.activeTabId)?.resourcePath ?? null;
}
function replaceGroupNode(node: EditorLayoutNode, groupId: EditorGroupId, replacement: EditorLayoutNode): EditorLayoutNode {
  if (node.kind === "group") return node.groupId === groupId ? replacement : node;
  const children = node.children.map((child) => replaceGroupNode(child, groupId, replacement));
  return children.some((child, index) => child !== node.children[index]) ? { ...node, children } : node;
}
function normalizedEditorSizes(sizes: number[], expectedLength: number): number[] | null {
  if (sizes.length !== expectedLength || sizes.some((size) => !Number.isFinite(size) || size <= 0)) return null;
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (!Number.isFinite(total) || total <= 0) return null;
  return sizes.map((size) => size / total);
}
function resizeSplitNode(node: EditorLayoutNode, splitId: string, sizes: number[]): EditorLayoutNode {
  if (node.kind === "group") return node;
  if (node.id === splitId) {
    const normalized = normalizedEditorSizes(sizes, node.children.length);
    if (!normalized || normalized.every((size, index) => Math.abs(size - node.sizes[index]) <= 0.000001)) return node;
    return { ...node, sizes: normalized };
  }
  const children = node.children.map((child) => resizeSplitNode(child, splitId, sizes));
  return children.some((child, index) => child !== node.children[index]) ? { ...node, children } : node;
}
function removeGroupNode(node: EditorLayoutNode, groupId: EditorGroupId): { node: EditorLayoutNode | null; removed: boolean } {
  if (node.kind === "group") return node.groupId === groupId ? { node: null, removed: true } : { node, removed: false };
  let removed = false;
  const children: EditorLayoutNode[] = [];
  const sizes: number[] = [];
  node.children.forEach((child, index) => {
    const result = removeGroupNode(child, groupId);
    removed ||= result.removed;
    if (!result.node) return;
    children.push(result.node);
    const currentSize = node.sizes[index];
    sizes.push(Number.isFinite(currentSize) && currentSize > 0 ? currentSize : 1);
  });
  if (!removed) return { node, removed: false };
  if (children.length === 0) return { node: null, removed: true };
  if (children.length === 1) return { node: children[0], removed: true };
  return { node: { ...node, children, sizes: normalizedEditorSizes(sizes, children.length) ?? children.map(() => 1 / children.length) }, removed: true };
}
function groupIdsInLayout(node: EditorLayoutNode): EditorGroupId[] {
  return node.kind === "group" ? [node.groupId] : node.children.flatMap(groupIdsInLayout);
}
function retainReferencedFiles(files: OpenFile[], groups: Record<EditorGroupId, EditorGroup>): OpenFile[] {
  const referencedPaths = new Set(Object.values(groups).flatMap((group) => group.tabs.map((tab) => tab.resourcePath)));
  return files.filter((file) => referencedPaths.has(file.path));
}
function withoutUnavailableTabs(groups: Record<EditorGroupId, EditorGroup>, availablePaths: Set<string>): Record<EditorGroupId, EditorGroup> {
  return Object.fromEntries(Object.entries(groups).map(([id, group]) => {
    const tabs = group.tabs.filter((tab) => availablePaths.has(tab.resourcePath));
    const activeTabId = tabs.some((tab) => tab.id === group.activeTabId) ? group.activeTabId : tabs.at(-1)?.id ?? null;
    const unchanged = tabs.length === group.tabs.length && tabs.every((tab, index) => tab === group.tabs[index]);
    return [id, unchanged && activeTabId === group.activeTabId ? group : { ...group, tabs, activeTabId }];
  }));
}

function closeTabsFromGroup(state: AppState, groupId: EditorGroupId, tabIds: Iterable<string>): Partial<AppState> {
  const group = state.editorGroups[groupId];
  if (!group) return {};
  const closingIds = new Set(tabIds);
  if (!closingIds.size || !group.tabs.some((tab) => closingIds.has(tab.id))) return {};
  const activeIndex = group.tabs.findIndex((tab) => tab.id === group.activeTabId);
  const tabs = group.tabs.filter((tab) => !closingIds.has(tab.id));
  let activeTabId = group.activeTabId;
  if (activeTabId && closingIds.has(activeTabId)) {
    const previous = group.tabs.slice(0, Math.max(0, activeIndex)).reverse().find((tab) => !closingIds.has(tab.id));
    const next = group.tabs.slice(Math.max(0, activeIndex + 1)).find((tab) => !closingIds.has(tab.id));
    activeTabId = previous?.id ?? next?.id ?? null;
  }
  const editorGroups = { ...state.editorGroups, [groupId]: { ...group, tabs, activeTabId } };
  return {
    editorGroups,
    openFiles: retainReferencedFiles(state.openFiles, editorGroups),
    activePath: activePathFor(editorGroups, state.activeGroupId)
  };
}

function dirtyPathsDiscardedByClosingTabs(state: AppState, groupId: EditorGroupId, tabIds: Iterable<string>): string[] {
  const group = state.editorGroups[groupId];
  if (!group) return [];
  const closingIds = new Set(tabIds);
  const candidatePaths = new Set(group.tabs.filter((tab) => closingIds.has(tab.id)).map((tab) => tab.resourcePath));
  return [...candidatePaths].filter((path) => {
    const file = state.openFiles.find((item) => item.path === path);
    if (!file || file.content === file.savedContent) return false;
    return !Object.values(state.editorGroups).some((candidateGroup) => candidateGroup.tabs.some((tab) => tab.resourcePath === path && !(candidateGroup.id === groupId && closingIds.has(tab.id))));
  });
}

function confirmDiscardDirtyPaths(paths: string[]): boolean {
  if (!paths.length) return true;
  const names = paths.slice(0, 6).map((path) => `- ${path.split(/[\\/]/).at(-1) ?? path}`).join("\n");
  const remainder = paths.length > 6 ? `\n- and ${paths.length - 6} more` : "";
  return window.confirm(`Close ${paths.length === 1 ? "this editor" : "these editors"} and discard unsaved changes?\n\n${names}${remainder}`);
}

function closeGroupFromState(state: AppState, groupId: EditorGroupId): Partial<AppState> {
  const group = state.editorGroups[groupId];
  const orderedGroupIds = groupIdsInLayout(state.editorLayout);
  if (!group || !orderedGroupIds.includes(groupId)) return {};
  if (orderedGroupIds.length === 1) {
    const rootGroup: EditorGroup = { ...group, tabs: [], activeTabId: null };
    return {
      editorGroups: { [groupId]: rootGroup },
      editorLayout: { kind: "group", groupId },
      activeGroupId: groupId,
      openFiles: [],
      activePath: null
    };
  }
  const result = removeGroupNode(state.editorLayout, groupId);
  if (!result.removed || !result.node) return {};
  const editorGroups = Object.fromEntries(Object.entries(state.editorGroups).filter(([id]) => id !== groupId)) as Record<EditorGroupId, EditorGroup>;
  const survivingGroupIds = groupIdsInLayout(result.node).filter((id) => Boolean(editorGroups[id]));
  if (survivingGroupIds.length === 0) {
    const initial = createInitialEditorState();
    return { ...initial, openFiles: [] };
  }
  const closedIndex = orderedGroupIds.indexOf(groupId);
  const activeGroupId = state.activeGroupId !== groupId && survivingGroupIds.includes(state.activeGroupId)
    ? state.activeGroupId
    : survivingGroupIds[Math.min(closedIndex, survivingGroupIds.length - 1)];
  return {
    editorGroups,
    editorLayout: result.node,
    activeGroupId,
    openFiles: retainReferencedFiles(state.openFiles, editorGroups),
    activePath: activePathFor(editorGroups, activeGroupId)
  };
}

export interface OpenEditorOptions { groupId?: EditorGroupId; preserveFocus?: boolean }

export interface AppState {
  workspaceRoot: string;
  workspaceSession: number;
  workspaceTree: FileNode | null;
  openFiles: OpenFile[];
  editorGroups: Record<EditorGroupId, EditorGroup>;
  editorLayout: EditorLayoutNode;
  activeGroupId: EditorGroupId;
  /** Compatibility projection for EditorArea while it is migrated to group selectors. */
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
  setWorkspace(root: string, tree: FileNode): boolean;
  openFile(path: string, name: string, options?: OpenEditorOptions): Promise<void>;
  activateEditor(groupId: EditorGroupId, tabId: string): void;
  closeEditor(groupId: EditorGroupId, tabId: string): void;
  requestCloseEditor(groupId: EditorGroupId, tabId: string): boolean;
  requestCloseEditors(groupId: EditorGroupId, tabIds: string[]): boolean;
  splitEditorGroup(groupId: EditorGroupId, orientation: EditorSplitOrientation): void;
  closeEditorGroup(groupId: EditorGroupId): void;
  requestCloseEditorGroup(groupId: EditorGroupId): boolean;
  resizeEditorSplit(splitId: string, sizes: number[]): void;
  focusEditorGroup(groupId: EditorGroupId): void;
  /** Compatibility aliases for EditorArea while it is migrated to group-aware actions. */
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

export const selectActiveGroup = (state: AppState): EditorGroup | undefined => state.editorGroups[state.activeGroupId];
export const selectActiveTab = (state: AppState): EditorTab | undefined => {
  const group = selectActiveGroup(state);
  return group?.tabs.find((tab) => tab.id === group.activeTabId);
};
export const selectActivePath = (state: AppState): string | null => selectActiveTab(state)?.resourcePath ?? null;
export const selectActiveFile = (state: AppState): OpenFile | undefined => {
  const path = selectActivePath(state);
  return path ? state.openFiles.find((file) => file.path === path) : undefined;
};

const initialEditorState = createInitialEditorState();

export const useAppStore = create<AppState>((set, get) => ({
  workspaceRoot: "",
  workspaceSession: 0,
  workspaceTree: null,
  openFiles: [],
  ...initialEditorState,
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
  setWorkspace: (workspaceRoot, workspaceTree) => {
    const dirtyPaths = get().openFiles.filter((file) => file.content !== file.savedContent).map((file) => file.path);
    if (!confirmDiscardDirtyPaths(dirtyPaths)) return false;
    savePreference("openforge.lastWorkspace", workspaceRoot);
    set((state) => ({ workspaceRoot, workspaceSession: state.workspaceSession + 1, workspaceTree, openFiles: [], ...createInitialEditorState(), gitStatus: {}, aiReviews: [] }));
    void get().refreshGitStatus();
    return true;
  },
  openFile: async (requestedPath, name, options = {}) => {
    const path = canonicalEditorPath(requestedPath);
    const root = get().workspaceRoot;
    const requestedGroupId = options.groupId ?? get().activeGroupId;
    const existing = get().openFiles.find((file) => file.path === path);
    const content = existing ? undefined : await readTextFile(root, path);
    set((state) => {
      if (state.workspaceRoot !== root) return {};
      const group = state.editorGroups[requestedGroupId];
      if (!group) return {};
      const currentFile = state.openFiles.find((file) => file.path === path);
      const file: OpenFile = currentFile ?? { path, name, language: languageFromPath(path), content: content ?? "", savedContent: content ?? "" };
      const tabId = textTabId(path);
      const tabs = group.tabs.some((tab) => tab.id === tabId) ? group.tabs : [...group.tabs, createTextTab(path)];
      const editorGroups = { ...state.editorGroups, [group.id]: { ...group, tabs, activeTabId: tabId } };
      const activeGroupId = options.preserveFocus ? state.activeGroupId : group.id;
      return {
        openFiles: currentFile ? state.openFiles : [...state.openFiles, file],
        editorGroups,
        activeGroupId,
        activePath: activePathFor(editorGroups, activeGroupId)
      };
    });
  },
  activateEditor: (groupId, tabId) => {
    const state = get();
    const group = state.editorGroups[groupId];
    const tab = group?.tabs.find((item) => item.id === tabId);
    if (!group || !tab) return;
    if (group.activeTabId === tabId && state.activeGroupId === groupId && state.activePath === tab.resourcePath) return;
    const editorGroups = group.activeTabId === tabId ? state.editorGroups : { ...state.editorGroups, [groupId]: { ...group, activeTabId: tabId } };
    set({ editorGroups, activeGroupId: groupId, activePath: tab.resourcePath });
  },
  closeEditor: (groupId, tabId) => { get().requestCloseEditor(groupId, tabId); },
  requestCloseEditor: (groupId, tabId) => get().requestCloseEditors(groupId, [tabId]),
  requestCloseEditors: (groupId, tabIds) => {
    const state = get();
    if (!state.editorGroups[groupId]?.tabs.some((tab) => tabIds.includes(tab.id))) return false;
    if (!confirmDiscardDirtyPaths(dirtyPathsDiscardedByClosingTabs(state, groupId, tabIds))) return false;
    set((current) => closeTabsFromGroup(current, groupId, tabIds));
    return true;
  },
  splitEditorGroup: (groupId, orientation) => set((state) => {
    const group = state.editorGroups[groupId];
    const activeTab = group?.tabs.find((tab) => tab.id === group.activeTabId);
    if (!group || !activeTab) return {};
    const newGroupId = nextEditorId("group");
    const newGroup: EditorGroup = { id: newGroupId, tabs: [{ ...activeTab }], activeTabId: activeTab.id };
    const replacement: EditorLayoutNode = {
      kind: "split",
      id: nextEditorId("split"),
      orientation,
      children: [{ kind: "group", groupId }, { kind: "group", groupId: newGroupId }],
      sizes: [0.5, 0.5]
    };
    const editorLayout = replaceGroupNode(state.editorLayout, groupId, replacement);
    if (editorLayout === state.editorLayout) return {};
    return {
      editorGroups: { ...state.editorGroups, [newGroupId]: newGroup },
      editorLayout,
      activeGroupId: newGroupId,
      activePath: activeTab.resourcePath
    };
  }),
  closeEditorGroup: (groupId) => { get().requestCloseEditorGroup(groupId); },
  requestCloseEditorGroup: (groupId) => {
    const state = get();
    const group = state.editorGroups[groupId];
    if (!group) return false;
    if (!confirmDiscardDirtyPaths(dirtyPathsDiscardedByClosingTabs(state, groupId, group.tabs.map((tab) => tab.id)))) return false;
    set((current) => closeGroupFromState(current, groupId));
    return true;
  },
  resizeEditorSplit: (splitId, sizes) => set((state) => {
    const editorLayout = resizeSplitNode(state.editorLayout, splitId, sizes);
    return editorLayout === state.editorLayout ? {} : { editorLayout };
  }),
  focusEditorGroup: (groupId) => {
    const state = get();
    if (!state.editorGroups[groupId]) return;
    const activePath = activePathFor(state.editorGroups, groupId);
    if (state.activeGroupId === groupId && state.activePath === activePath) return;
    set({ activeGroupId: groupId, activePath });
  },
  closeFile: (requestedPath) => {
    const path = canonicalEditorPath(requestedPath);
    const state = get();
    const activeGroup = state.editorGroups[state.activeGroupId];
    const targetGroup = activeGroup?.tabs.some((tab) => tab.resourcePath === path)
      ? activeGroup
      : Object.values(state.editorGroups).find((group) => group.tabs.some((tab) => tab.resourcePath === path));
    const tab = targetGroup?.tabs.find((item) => item.resourcePath === path);
    if (targetGroup && tab) get().requestCloseEditor(targetGroup.id, tab.id);
  },
  setActive: (requestedPath) => {
    const path = canonicalEditorPath(requestedPath);
    const state = get();
    const activeGroup = state.editorGroups[state.activeGroupId];
    const targetGroup = activeGroup?.tabs.some((tab) => tab.resourcePath === path)
      ? activeGroup
      : Object.values(state.editorGroups).find((group) => group.tabs.some((tab) => tab.resourcePath === path));
    const tab = targetGroup?.tabs.find((item) => item.resourcePath === path);
    if (targetGroup && tab) get().activateEditor(targetGroup.id, tab.id);
  },
  updateFile: (requestedPath, content) => {
    const path = canonicalEditorPath(requestedPath);
    const state = get();
    const target = state.openFiles.find((file) => file.path === path);
    if (!target || target.content === content) return;
    set({ openFiles: state.openFiles.map((file) => file.path === path ? { ...file, content } : file) });
  },
  saveFile: async (path) => {
    const state = get();
    const targetPath = path ? canonicalEditorPath(path) : selectActivePath(state);
    const target = state.openFiles.find((file) => file.path === targetPath);
    if (!target) return;
    const snapshot = { path: target.path, content: target.content };
    await writeFileSnapshot(state.workspaceRoot, snapshot.path, snapshot.content);
    if (get().workspaceRoot === state.workspaceRoot) {
      set((current) => ({ openFiles: current.openFiles.map((file) => file.path === snapshot.path ? { ...file, savedContent: snapshot.content } : file) }));
    }
    void get().refreshGitStatus();
  },
  saveAll: async () => {
    const state = get();
    const snapshots = state.openFiles.filter((item) => item.content !== item.savedContent).map((file) => ({ path: file.path, content: file.content }));
    if (!snapshots.length) return;
    const results = await Promise.allSettled(snapshots.map((snapshot) => writeFileSnapshot(state.workspaceRoot, snapshot.path, snapshot.content)));
    const savedByPath = new Map(snapshots.flatMap((snapshot, index) => results[index].status === "fulfilled" ? [[snapshot.path, snapshot.content] as const] : []));
    if (get().workspaceRoot === state.workspaceRoot && savedByPath.size) {
      set((current) => ({ openFiles: current.openFiles.map((file) => savedByPath.has(file.path) ? { ...file, savedContent: savedByPath.get(file.path) ?? "" } : file) }));
    }
    void get().refreshGitStatus();
    const failure = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
    if (failure) throw failure.reason;
  },
  refreshWorkspace: async () => {
    const root = get().workspaceRoot;
    if (!root) return;
    const workspaceTree = await openWorkspace(root);
    if (get().workspaceRoot === root) set({ workspaceTree });
  },
  refreshGitStatus: async () => {
    const root = get().workspaceRoot;
    if (!root) return set({ gitStatus: {} });
    try {
      const gitStatus = Object.fromEntries((await getGitStatus(root)).map((file) => [file.path.replace(/\\/g, "/"), file.status]));
      if (get().workspaceRoot === root) set({ gitStatus });
    } catch {
      if (get().workspaceRoot === root) set({ gitStatus: {} });
    }
  },
  addAiReviews: (reviews) => set((state) => ({ aiReviews: [...state.aiReviews, ...reviews] })),
  resolveAiHunk: async (reviewId, hunkId, action) => {
    const initialState = get();
    const root = initialState.workspaceRoot;
    const review = initialState.aiReviews.find((item) => item.id === reviewId);
    if (!review) return;
    const documentPath = canonicalEditorPath(review.path);
    await runFileOperation(root, documentPath, async () => {
      let liveState = get();
      if (liveState.workspaceRoot !== root || liveState.aiReviews.find((item) => item.id === reviewId) !== review) throw new Error("This AI review changed before the action could be applied.");
      const openFile = liveState.openFiles.find((file) => file.path === documentPath);
      if (openFile && openFile.content !== review.current) throw new Error("This file changed after the AI edit. Save or revert your newer work before resolving this hunk.");
      let diskCurrent: string;
      try {
        diskCurrent = await readTextFile(root, documentPath);
      } catch {
        throw new Error("This file was deleted after the AI edit. Save or restore it before resolving this hunk.");
      }
      liveState = get();
      const latestFile = liveState.openFiles.find((file) => file.path === documentPath);
      if (liveState.workspaceRoot !== root || liveState.aiReviews.find((item) => item.id === reviewId) !== review || (latestFile && latestFile.content !== review.current) || diskCurrent !== review.current) {
        throw new Error("This file changed after the AI edit. Save or revert your newer work before resolving this hunk.");
      }
      const current = review.current;
      const hunks = review.hunks.map((hunk) => hunk.id === hunkId ? { ...hunk, status: action === "keep" ? "kept" as const : "undone" as const } : hunk);
      const next = composeReview(review, hunks);
      if (next !== current) await writeTextFile(root, documentPath, next);
      const afterWrite = get();
      if (afterWrite.workspaceRoot !== root) return;
      const reviewUnchanged = afterWrite.aiReviews.find((item) => item.id === reviewId) === review;
      set((state) => ({
        aiReviews: reviewUnchanged ? state.aiReviews.map((item) => item.id === reviewId ? { ...item, current: next, hunks } : item) : state.aiReviews,
        openFiles: state.openFiles.map((file) => file.path !== documentPath ? file : file.content === current ? { ...file, content: next, savedContent: next } : { ...file, savedContent: next })
      }));
    });
    void get().refreshGitStatus();
  },
  clearAiReviews: (messageId) => set((state) => ({ aiReviews: state.aiReviews.filter((review) => review.messageId !== messageId) })),
  reloadWorkspacePaths: async (paths) => {
    const root = get().workspaceRoot;
    const canonicalRoot = canonicalEditorPath(root).replace(/\/$/, "");
    const windowsWorkspace = /^[a-z]:(?:\/|$)/.test(canonicalRoot);
    const normalized = new Set(paths.map((path) => {
      const canonical = canonicalEditorPath(path);
      return windowsWorkspace ? canonical.toLowerCase() : canonical;
    }));
    const reloads = new Map<string, { startContent: string; startSavedContent: string | null; content: string | null }>();
    for (const file of get().openFiles) {
      const relative = file.path.startsWith(`${canonicalRoot}/`) ? file.path.slice(canonicalRoot.length + 1) : file.path;
      if (!normalized.has(relative) && !normalized.has(file.path)) continue;
      try {
        reloads.set(file.path, { startContent: file.content, startSavedContent: file.savedContent, content: await readTextFile(root, file.path) });
      } catch {
        reloads.set(file.path, { startContent: file.content, startSavedContent: file.savedContent, content: null });
      }
    }
    if (get().workspaceRoot !== root) return;
    set((state) => {
      const nextFiles = state.openFiles.flatMap((file) => {
        const reload = reloads.get(file.path);
        if (!reload || file.savedContent !== reload.startSavedContent) return [file];
        const wasCleanAndUnchanged = reload.startContent === reload.startSavedContent && file.content === reload.startContent;
        if (reload.content === null) return wasCleanAndUnchanged ? [] : [{ ...file, savedContent: null }];
        return [{ ...file, content: wasCleanAndUnchanged ? reload.content : file.content, savedContent: reload.content }];
      });
      const editorGroups = withoutUnavailableTabs(state.editorGroups, new Set(nextFiles.map((file) => file.path)));
      return { openFiles: nextFiles, editorGroups, activePath: activePathFor(editorGroups, state.activeGroupId) };
    });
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

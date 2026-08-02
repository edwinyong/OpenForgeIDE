import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { AppliedChangeSet, ChatMessage, Conversation, FileNode, GitBranchInfo, GitFileStatus, SearchHit, StoredMessage, WorkspaceChange } from "../types";
import { demoFiles, demoRoot, demoTree } from "./mockWorkspace";

const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const isElectron = () => typeof window !== "undefined" && Boolean(window.openforge);
const nativeInvoke = <T>(method: string, params: Record<string, unknown> = {}) => {
  if (isElectron()) return window.openforge!.invoke<T>(method, params);
  if (isTauri()) return invoke<T>(method, params);
  return Promise.reject<T>(new Error("This action requires the OpenForge desktop runtime"));
};
const demoConversations: Conversation[] = [];
const demoMessages = new Map<string, StoredMessage[]>();

export async function chooseWorkspace(): Promise<string | null> {
  if (isElectron()) return window.openforge!.chooseWorkspace();
  if (!isTauri()) return demoRoot;
  const result = await open({ directory: true, multiple: false });
  return typeof result === "string" ? result : null;
}

export async function openWorkspace(root: string): Promise<FileNode> {
  if (!isTauri() && !isElectron()) return demoTree;
  return nativeInvoke<FileNode>("open_workspace", { root });
}

export async function listDirectory(root: string, path: string): Promise<FileNode[]> {
  if (!isTauri() && !isElectron()) return demoTree.children ?? [];
  return nativeInvoke<FileNode[]>("list_directory", { root, path });
}

export async function readTextFile(root: string, path: string): Promise<string> {
  if (!isTauri() && !isElectron()) return demoFiles[path] ?? `// ${path}\n`;
  return nativeInvoke<string>("read_text_file", { root, path });
}

export async function writeTextFile(root: string, path: string, contents: string): Promise<void> {
  if (!isTauri() && !isElectron()) {
    demoFiles[path] = contents;
    return;
  }
  await nativeInvoke("write_text_file", { root, path, contents });
}

export async function searchWorkspace(root: string, query: string): Promise<SearchHit[]> {
  if (!isTauri() && !isElectron()) {
    const q = query.toLowerCase();
    return Object.entries(demoFiles).flatMap(([path, text]) =>
      text.split("\n").flatMap((line, i) => line.toLowerCase().includes(q) ? [{
        path,
        relativePath: path.replace(`${demoRoot}/`, ""),
        line: i + 1,
        column: line.toLowerCase().indexOf(q) + 1,
        preview: line.trim()
      }] : [])
    );
  }
  return nativeInvoke<SearchHit[]>("search_workspace", { root, query, maxResults: 250 });
}

export type FileSearchHit = { path: string; relativePath: string; score: number };
export async function findFiles(root: string, query: string, maxResults = 100): Promise<FileSearchHit[]> {
  if (!isTauri() && !isElectron()) return Object.keys(demoFiles).filter((path) => path.toLowerCase().includes(query.toLowerCase())).slice(0, maxResults).map((path, index) => ({ path, relativePath: path.replace(`${demoRoot}/`, ""), score: 1000 - index }));
  return nativeInvoke<FileSearchHit[]>("find_files", { root, query, maxResults });
}

export async function getGitStatus(root: string): Promise<GitFileStatus[]> {
  if (!isTauri() && !isElectron()) return [
    { path: "src/App.tsx", status: "M" },
    { path: "src/agent.ts", status: "A" }
  ];
  return nativeInvoke<GitFileStatus[]>("git_status", { root });
}

export async function getGitDiff(root: string): Promise<string> {
  if (!isTauri() && !isElectron()) return `diff --git a/src/App.tsx b/src/App.tsx\n+// AI-ready workbench\n`;
  return nativeInvoke<string>("git_diff", { root });
}

export const stageAll = (root: string) => nativeInvoke<string>("git_stage_all", { root });
export const commitChanges = (root: string, message: string) => nativeInvoke<string>("git_commit", { root, message });
export const getGitBranches = (root: string) => nativeInvoke<GitBranchInfo[]>("git_branches", { root });
export const checkoutBranch = (root: string, branch: string) => nativeInvoke<string>("git_checkout", { root, branch });
export const pullBranch = (root: string) => nativeInvoke<string>("git_pull", { root });
export const pushBranch = (root: string) => nativeInvoke<string>("git_push", { root });
export const getGithubItems = (root: string, kind: "pulls" | "issues" | "actions") => nativeInvoke<unknown>("github_items", { root, kind });

export async function saveProviderSecret(providerId: string, secret: string): Promise<void> {
  if (!isTauri() && !isElectron()) return;
  await nativeInvoke("save_provider_secret", { providerId, secret });
}

export async function hasProviderSecret(providerId: string) { if (!isTauri() && !isElectron()) return false; return nativeInvoke<boolean>("has_provider_secret", { providerId }); }
export async function deleteProviderSecret(providerId: string) { if (!isTauri() && !isElectron()) return; await nativeInvoke<void>("delete_provider_secret", { providerId }); }
export async function saveGithubSecret(secret: string) { if (!isTauri() && !isElectron()) return; await nativeInvoke<void>("save_github_secret", { secret }); }

export async function listModels(providerId: string, baseUrl: string): Promise<string[]> {
  if (!isTauri() && !isElectron()) return ["qwen2.5-coder:7b", "deepseek-coder-v2", "custom-model"];
  return nativeInvoke<string[]>("list_models", { providerId, baseUrl });
}

export async function chatCompletion(args: {
  providerId: string;
  baseUrl: string;
  model: string;
  messages: ChatMessage[];
  workspaceRoot?: string;
  localOnly: boolean;
  temperature: number;
  maxTokens: number;
}): Promise<string> {
  if (!isTauri() && !isElectron()) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    const last = args.messages.at(-1)?.content ?? "";
    return `I reviewed the current workspace context.\n\nFor **${last.slice(0, 80)}**, I would first inspect the active file, produce a minimal patch, then run the relevant checks. This browser preview uses a mock response; the Tauri build calls your configured local or custom OpenAI-compatible endpoint directly from Rust.`;
  }
  return nativeInvoke<string>("chat_completion", { request: args });
}

export async function createEmbeddings(args: { providerId: string; baseUrl: string; model: string; input: string[]; localOnly: boolean }): Promise<number[][]> {
  if (!isTauri() && !isElectron()) return args.input.map((text) => { const vector = Array.from({ length: 16 }, () => 0); for (let index = 0; index < text.length; index++) vector[index % vector.length] += text.charCodeAt(index) / 255; return vector; });
  return nativeInvoke<number[][]>("create_embeddings", { request: args });
}

export type AgentToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type AgentAssistantMessage = { role: "assistant"; content?: string | null; tool_calls?: AgentToolCall[] };
export async function agentCompletion(args: { providerId: string; baseUrl: string; model: string; messages: unknown[]; tools: unknown[]; localOnly: boolean; temperature: number; maxTokens: number }): Promise<AgentAssistantMessage> {
  if (!isTauri() && !isElectron()) return { role: "assistant", content: JSON.stringify({ message: "Browser preview cannot run workspace tools.", changes: [] }) };
  return nativeInvoke<AgentAssistantMessage>("agent_completion", { request: args });
}

export async function createTerminal(cwd: string): Promise<string> {
  if (!isTauri() && !isElectron()) return "browser-demo";
  return nativeInvoke<string>("create_terminal", { cwd });
}

export async function terminalWrite(sessionId: string, data: string): Promise<void> {
  if (!isTauri() && !isElectron()) return;
  await nativeInvoke("terminal_write", { sessionId, data });
}

export async function terminalResize(sessionId: string, cols: number, rows: number): Promise<void> {
  if (!isTauri() && !isElectron()) return;
  await nativeInvoke("terminal_resize", { sessionId, cols, rows });
}

export async function closeTerminal(sessionId: string): Promise<void> {
  if (!isTauri() && !isElectron()) return;
  await nativeInvoke("close_terminal", { sessionId });
}

export async function listenTerminal(
  handler: (event: { sessionId: string; data: string; exited?: boolean }) => void
): Promise<UnlistenFn> {
  if (isElectron()) return window.openforge!.on("terminal-output", (payload) => handler(payload as { sessionId: string; data: string; exited?: boolean }));
  if (!isTauri()) return () => undefined;
  return listen("terminal-output", (event) => handler(event.payload as { sessionId: string; data: string; exited?: boolean }));
}


export type IndexedHit = { relativePath: string; line: number; preview: string; score: number };
export const rebuildIndex = (root: string) => nativeInvoke<{ files: number; chunks: number; skipped: number }>("rebuild_index", { root });
export const queryIndex = (root: string, query: string, limit = 20) => nativeInvoke<IndexedHit[]>("query_index", { root, query, limit });
export type EmbeddingChunk = { path: string; line: number; content: string; hash: string };
export const pendingEmbeddingChunks = (root: string, limit = 32) => nativeInvoke<EmbeddingChunk[]>("pending_embedding_chunks", { root, limit });
export const saveCodeEmbeddings = (root: string, embeddings: Array<{ path: string; line: number; hash: string; embedding: number[] }>) => nativeInvoke<void>("save_code_embeddings", { root, embeddings });
export const querySemanticIndex = (root: string, embedding: number[], limit = 20) => nativeInvoke<IndexedHit[]>("query_semantic_index", { root, embedding, limit });
export const applyChanges = (root: string, changes: Array<{ path: string; expectedHash?: string; content: string }>) => nativeInvoke<Array<{ path: string; previousHash: string; newHash: string }>>("apply_changes", { root, changes });
export const applyWorkspaceChanges = (root: string, changes: WorkspaceChange[]) => nativeInvoke<AppliedChangeSet>("apply_workspace_changes", { root, changes });
export const restoreCheckpoint = (root: string, checkpointId: string) => nativeInvoke<string[]>("restore_checkpoint", { root, checkpointId });
export const listCheckpoints = (root: string) => nativeInvoke<string[]>("list_checkpoints", { root });
export async function createConversation(workspaceRoot: string, title = "New chat"): Promise<Conversation> {
  if (isTauri() || isElectron()) return nativeInvoke("create_conversation", { workspaceRoot, title });
  const now = Date.now();
  const conversation = { id: crypto.randomUUID(), workspaceRoot, title, createdAt: now, updatedAt: now };
  demoConversations.unshift(conversation);
  demoMessages.set(conversation.id, []);
  return conversation;
}
export async function listConversations(workspaceRoot: string): Promise<Conversation[]> {
  if (isTauri() || isElectron()) return nativeInvoke("list_conversations", { workspaceRoot });
  return demoConversations.filter((conversation) => conversation.workspaceRoot === workspaceRoot);
}
export async function deleteConversation(conversationId: string): Promise<void> {
  if (isTauri() || isElectron()) return nativeInvoke("delete_conversation", { conversationId });
  const index = demoConversations.findIndex((conversation) => conversation.id === conversationId);
  if (index >= 0) demoConversations.splice(index, 1);
  demoMessages.delete(conversationId);
}
export async function listMessages(conversationId: string): Promise<StoredMessage[]> {
  if (isTauri() || isElectron()) return nativeInvoke("list_messages", { conversationId });
  return [...(demoMessages.get(conversationId) ?? [])];
}
export async function saveMessage(message: { conversationId: string; role: string; content: string; checkpointId?: string; embedding?: number[] }): Promise<StoredMessage> {
  if (isTauri() || isElectron()) return nativeInvoke("save_message", { message });
  const role: StoredMessage["role"] = message.role === "system" || message.role === "assistant" ? message.role : "user";
  const stored: StoredMessage = { id: crypto.randomUUID(), conversationId: message.conversationId, role, content: message.content, createdAt: Date.now(), ...(message.checkpointId ? { checkpointId: message.checkpointId } : {}) };
  demoMessages.set(message.conversationId, [...(demoMessages.get(message.conversationId) ?? []), stored]);
  const conversation = demoConversations.find((item) => item.id === message.conversationId);
  if (conversation) conversation.updatedAt = stored.createdAt;
  return stored;
}
export async function markMessageReverted(messageId: string): Promise<void> {
  if (isTauri() || isElectron()) return nativeInvoke("mark_message_reverted", { messageId });
  for (const messages of demoMessages.values()) {
    const message = messages.find((item) => item.id === messageId);
    if (message) message.revertedAt = Date.now();
  }
}
export async function setMessageEmbedding(messageId: string, embedding: number[]): Promise<void> {
  if (isTauri() || isElectron()) return nativeInvoke("set_message_embedding", { messageId, embedding });
}
export async function searchChatHistory(workspaceRoot: string, query: string, embedding?: number[], limit = 12): Promise<Array<{ messageId: string; conversationId: string; role: string; content: string; score: number }>> {
  if (isTauri() || isElectron()) return nativeInvoke("search_history", { workspaceRoot, query, embedding, limit });
  const conversationIds = new Set(demoConversations.filter((conversation) => conversation.workspaceRoot === workspaceRoot).map((conversation) => conversation.id));
  const needle = query.toLowerCase();
  return [...demoMessages.values()].flat().filter((message) => conversationIds.has(message.conversationId) && message.content.toLowerCase().includes(needle)).slice(0, limit).map((message) => ({ messageId: message.id, conversationId: message.conversationId, role: message.role, content: message.content, score: 1 }));
}
export const getWorkspaceTrust = (root: string) => nativeInvoke<{ trusted: boolean }>("get_workspace_trust", { root });
export const setWorkspaceTrust = (root: string, trusted: boolean) => nativeInvoke<void>("set_workspace_trust", { root, trusted });
export type McpServer = { id: string; command: string; args: string[]; env: Record<string, string>; enabled: boolean };
export type CommunityMcpServer = { id: string; title: string; description: string; version: string; command: string; args: string[]; env: Record<string, string>; requiredInputs: string[]; installable: boolean; sourceUrl?: string };
export const listMcpServers = (root: string) => nativeInvoke<McpServer[]>("list_mcp_servers", { root });
export const saveMcpServers = (root: string, servers: McpServer[]) => nativeInvoke<void>("save_mcp_servers", { root, servers });
export const searchMcpRegistry = (query: string) => nativeInvoke<CommunityMcpServer[]>("search_mcp_registry", { query });
export type InstalledExtension = { id: string; name: string; version: string; description: string; permissions: string[] };
export type RegistryExtension = { namespace: string; name: string; displayName?: string; description?: string; version: string; downloadCount?: number; files?: { download?: string } };
export const listExtensions = () => nativeInvoke<InstalledExtension[]>("list_extensions");
export const searchExtensions = (query: string) => nativeInvoke<{ extensions: RegistryExtension[] }>("search_extensions", { query });
export const installExtension = (id: string) => nativeInvoke<InstalledExtension>("install_extension", { id });
export const uninstallExtension = (id: string) => nativeInvoke<void>("uninstall_extension", { id });

export async function windowAction(action: "minimize" | "maximize" | "close") {
  if (isElectron()) return window.openforge!.window[action]();
  if (!isTauri()) return;
  const current = getCurrentWindow();
  if (action === "minimize") await current.minimize();
  if (action === "maximize") await current.toggleMaximize();
  if (action === "close") await current.close();
}

export async function openExternal(url: string) {
  if (!url.startsWith("https://")) throw new Error("Only HTTPS links can be opened");
  if (isElectron()) return window.openforge!.openExternal(url);
  window.open(url, "_blank", "noopener,noreferrer");
}

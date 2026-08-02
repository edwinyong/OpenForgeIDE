export const SIDECAR_PROTOCOL_VERSION = 1 as const;

export type SidecarState =
  | { kind: "stopped" }
  | { kind: "starting" }
  | { kind: "ready"; version: string; pid: number }
  | { kind: "error"; message: string };

export interface ProtocolInfo {
  protocolVersion: number;
  product: string;
  version: string;
  pid: number;
  capabilities: string[];
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  providerId: string;
  baseUrl: string;
  model: string;
  messages: ChatMessage[];
  workspaceRoot?: string;
  localOnly: boolean;
  temperature: number;
  maxTokens: number;
}

export interface AgentRequest extends Omit<ChatRequest, "messages" | "workspaceRoot"> {
  messages: unknown[];
  tools: unknown[];
}

export interface AgentToolCall {
  id: string;
  function: { name: string; arguments: string };
}

export interface AgentResponse {
  role?: string;
  content?: string | null;
  tool_calls?: AgentToolCall[];
}

export interface FileNode {
  name: string;
  path: string;
  relativePath: string;
  isDirectory: boolean;
}

export interface SearchHit {
  path: string;
  relativePath: string;
  line: number;
  column: number;
  preview: string;
}

export interface FileSearchHit {
  path: string;
  relativePath: string;
  score: number;
}

export interface IndexStats {
  files: number;
  chunks: number;
  skipped: number;
}

export interface IndexedHit {
  relativePath: string;
  line: number;
  preview: string;
  score: number;
}

export type WorkspaceChange =
  | { kind: "write"; path: string; content: string; expectedHash?: string }
  | { kind: "delete"; path: string; expectedHash?: string }
  | { kind: "mkdir"; path: string };

export interface AppliedChangeSet {
  checkpointId: string;
  changes: Array<{ path: string; kind: string }>;
}

export interface McpServer {
  id: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  enabled: boolean;
}

export interface SidecarMethods {
  protocol_info: { params: Record<string, never>; result: ProtocolInfo };
  save_provider_secret: { params: { providerId: string; secret: string }; result: null };
  delete_provider_secret: { params: { providerId: string }; result: null };
  list_models: { params: { providerId: string; baseUrl: string }; result: string[] };
  chat_completion: { params: { request: ChatRequest }; result: string };
  agent_completion: { params: { request: AgentRequest }; result: AgentResponse };
  list_directory: { params: { root: string; path: string }; result: FileNode[] };
  read_text_file: { params: { root: string; path: string }; result: string };
  search_workspace: { params: { root: string; query: string; maxResults?: number }; result: SearchHit[] };
  find_files: { params: { root: string; query: string; maxResults?: number }; result: FileSearchHit[] };
  rebuild_index: { params: { root: string }; result: IndexStats };
  query_index: { params: { root: string; query: string; limit?: number }; result: IndexedHit[] };
  apply_workspace_changes: { params: { root: string; changes: WorkspaceChange[] }; result: AppliedChangeSet };
  restore_checkpoint: { params: { root: string; checkpointId: string }; result: string[] };
  list_mcp_servers: { params: { root: string }; result: McpServer[] };
  list_checkpoints: { params: { root: string }; result: string[] };
}

export type SidecarMethod = keyof SidecarMethods;
export type SidecarParams<M extends SidecarMethod> = SidecarMethods[M]["params"];
export type SidecarResult<M extends SidecarMethod> = SidecarMethods[M]["result"];

export type SidecarResponse = {
  id?: number;
  result?: unknown;
  error?: unknown;
  event?: string;
  payload?: unknown;
};

export function parseProtocolInfo(value: unknown): ProtocolInfo {
  if (!value || typeof value !== "object") throw new Error("Sidecar handshake returned an invalid response");
  const info = value as Partial<ProtocolInfo>;
  if (info.protocolVersion !== SIDECAR_PROTOCOL_VERSION || info.product !== "OpenForge" || typeof info.version !== "string" || !Number.isSafeInteger(info.pid) || !Array.isArray(info.capabilities) || !info.capabilities.every((item) => typeof item === "string") || !info.capabilities.includes("chat")) {
    throw new Error(`Unsupported sidecar protocol: expected ${SIDECAR_PROTOCOL_VERSION}`);
  }
  return info as ProtocolInfo;
}

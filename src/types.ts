export type ActivityView = "explorer" | "search" | "git" | "github" | "extensions";
export type BottomView = "terminal" | "problems" | "output";
export type AiMode = "ask" | "edit" | "agent" | "plan";

export interface FileNode {
  name: string;
  path: string;
  relativePath: string;
  isDirectory: boolean;
  children?: FileNode[];
}

export interface OpenFile {
  path: string;
  name: string;
  language: string;
  content: string;
  savedContent: string | null;
  pinned?: boolean;
}

export type EditorGroupId = string;
export type EditorSplitOrientation = "horizontal" | "vertical";

export interface EditorTab {
  id: string;
  kind: "text";
  resourcePath: string;
  pinned: boolean;
}

export interface EditorGroup {
  id: EditorGroupId;
  tabs: EditorTab[];
  activeTabId: string | null;
}

export type EditorLayoutNode =
  | { kind: "group"; groupId: EditorGroupId }
  | {
      kind: "split";
      id: string;
      orientation: EditorSplitOrientation;
      children: EditorLayoutNode[];
      sizes: number[];
    };

export interface SearchHit {
  path: string;
  relativePath: string;
  line: number;
  column: number;
  preview: string;
}

export interface GitFileStatus {
  path: string;
  status: string;
}

export interface GitBranchInfo {
  name: string;
  current: boolean;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ProviderSettings {
  providerId: string;
  baseUrl: string;
  model: string;
  embeddingModel: string;
  apiKeyDraft: string;
  localOnly: boolean;
  temperature: number;
  maxTokens: number;
}

export interface Conversation { id: string; workspaceRoot: string; title: string; createdAt: number; updatedAt: number }
export interface StoredMessage { id: string; conversationId: string; role: "system" | "user" | "assistant"; content: string; createdAt: number; checkpointId?: string; revertedAt?: number }
export type WorkspaceChange =
  | { kind: "write"; path: string; expectedHash?: string; content: string }
  | { kind: "delete"; path: string; expectedHash?: string }
  | { kind: "mkdir"; path: string };
export interface AppliedChange { path: string; kind: string; previousHash?: string; newHash?: string; previousKind: string; newKind: string }
export interface AppliedChangeSet { checkpointId: string; changes: AppliedChange[] }
export interface AiEditHunk { id: string; beforeStart: number; beforeEnd: number; afterStart: number; afterEnd: number; status: "pending" | "kept" | "undone" }
export interface AiFileReview { id: string; messageId: string; checkpointId: string; path: string; before: string; after: string; current: string; hunks: AiEditHunk[] }

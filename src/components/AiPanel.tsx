import { useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import { Bot, ChevronDown, FileCode2, FolderSearch2, History, LoaderCircle, Paperclip, Plus, RotateCcw, Send, ShieldCheck, Sparkles, Trash2, Wrench, X } from "lucide-react";
import { agentCompletion, applyWorkspaceChanges, chatCompletion, createConversation, createEmbeddings, deleteConversation, findFiles, listConversations, listDirectory, listMessages, markMessageReverted, pendingEmbeddingChunks, queryIndex, querySemanticIndex, readTextFile, rebuildIndex, restoreCheckpoint, saveCodeEmbeddings, saveMessage, searchChatHistory, searchWorkspace, setMessageEmbedding } from "../lib/bridge";
import { createHunks } from "../lib/diff";
import { useAppStore } from "../store";
import type { ChatMessage, Conversation, ProviderSettings, StoredMessage, WorkspaceChange } from "../types";

type AgentEnvelope = { message: string; changes: WorkspaceChange[] };

export function AiPanel() {
  const { aiMode, setAiMode, provider, agent, workspaceRoot, openFiles, activePath, openFile, toggleAi, setSettingsOpen, addAiReviews, clearAiReviews, reloadWorkspacePaths } = useAppStore();
  const active = openFiles.find((file) => file.path === activePath);
  const historyRoot = workspaceRoot || "__global__";
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversationId, setConversationId] = useState<string>();
  const [messages, setMessages] = useState<StoredMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [contextMode, setContextMode] = useState<"file" | "codebase">("file");
  const [contextOpen, setContextOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const contextLabel = useMemo(() => contextMode === "codebase" ? "Entire codebase" : active?.name ?? "No active file", [active, contextMode]);

  useEffect(() => {
    let current = true;
    void listConversations(historyRoot).then(async (items) => {
      if (!current) return;
      setConversations(items);
      const first = items[0];
      setConversationId(first?.id);
      setMessages(first ? await listMessages(first.id) : []);
    }).catch((error) => setStatus(`History unavailable: ${String(error)}`));
    return () => { current = false; };
  }, [historyRoot]);

  useEffect(() => {
    if (!workspaceRoot || !provider.embeddingModel.trim()) return;
    let cancelled = false;
    void (async () => {
      try {
        await rebuildIndex(workspaceRoot);
        while (!cancelled) {
          const chunks = await pendingEmbeddingChunks(workspaceRoot, 24);
          if (!chunks.length) break;
          const vectors = await createEmbeddings({ providerId: provider.providerId, baseUrl: provider.baseUrl, model: provider.embeddingModel, input: chunks.map((chunk) => chunk.content.slice(0, 12000)), localOnly: provider.localOnly });
          if (cancelled) break;
          await saveCodeEmbeddings(workspaceRoot, chunks.map((chunk, index) => ({ path: chunk.path, line: chunk.line, hash: chunk.hash, embedding: vectors[index] })));
        }
      } catch { /* lexical search remains available */ }
    })();
    return () => { cancelled = true; };
  }, [workspaceRoot, provider.providerId, provider.baseUrl, provider.embeddingModel, provider.localOnly]);

  const embed = async (text: string) => {
    if (!provider.embeddingModel.trim()) return undefined;
    return (await createEmbeddings({ providerId: provider.providerId, baseUrl: provider.baseUrl, model: provider.embeddingModel, input: [text.slice(0, 24000)], localOnly: provider.localOnly }))[0];
  };
  const persistEmbedding = (message: StoredMessage) => { void embed(message.content).then((vector) => vector && setMessageEmbedding(message.id, vector)).catch(() => undefined); };

  const selectConversation = async (id: string) => {
    setConversationId(id); setMessages(await listMessages(id)); setHistoryOpen(false); setStatus("");
  };
  const newConversation = () => { setConversationId(undefined); setMessages([]); setHistoryOpen(false); setStatus(""); };
  const removeConversation = async (id: string) => {
    await deleteConversation(id);
    const next = conversations.filter((item) => item.id !== id);
    setConversations(next);
    if (conversationId === id) { setConversationId(next[0]?.id); setMessages(next[0] ? await listMessages(next[0].id) : []); }
  };

  const revert = async (message: StoredMessage) => {
    if (!message.checkpointId || message.revertedAt) return;
    setStatus("Reverting AI changes…");
    try {
      const paths = await restoreCheckpoint(workspaceRoot, message.checkpointId);
      await markMessageReverted(message.id);
      clearAiReviews(message.id);
      await reloadWorkspacePaths(paths);
      setMessages((items) => items.map((item) => item.id === message.id ? { ...item, revertedAt: Date.now() } : item));
      setStatus(`Reverted ${paths.length} AI change${paths.length === 1 ? "" : "s"}`);
    } catch (error) { setStatus(String(error)); }
  };

  const send = async () => {
    if (!input.trim() || busy) return;
    const prompt = input.trim();
    setInput(""); setBusy(true); setStatus("");
    try {
      let id = conversationId;
      if (!id) {
        const conversation = await createConversation(historyRoot, prompt.slice(0, 80));
        id = conversation.id; setConversationId(id); setConversations((items) => [conversation, ...items]);
      }
      const user = await saveMessage({ conversationId: id, role: "user", content: prompt });
      persistEmbedding(user);
      const next = [...messages, user]; setMessages(next);

      const lexicalContext = contextMode === "codebase" && workspaceRoot ? queryIndex(workspaceRoot, prompt, 12).catch(() => []) : Promise.resolve([]);
      const queryVector = await Promise.race([embed(prompt).catch(() => undefined), new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 1400))]);
      const [lexicalHits, semanticHits, memoryHits] = await Promise.all([lexicalContext, queryVector && workspaceRoot && contextMode === "codebase" ? querySemanticIndex(workspaceRoot, queryVector, 8).catch(() => []) : Promise.resolve([]), searchChatHistory(historyRoot, prompt, queryVector, 8).catch(() => [])]);
      const codeHits = [...semanticHits, ...lexicalHits].filter((hit, index, items) => items.findIndex((item) => item.relativePath === hit.relativePath && item.line === hit.line) === index).slice(0, 12);
      let context = active && contextMode === "file" ? `Active file: ${active.path}\n\n${active.content.slice(0, 24000)}` : "";
      if (codeHits.length) context += `\n\nFast code search results:\n${codeHits.map((hit) => `${hit.relativePath}:${hit.line}\n${hit.preview}`).join("\n\n")}`;
      if (memoryHits.length) context += `\n\nRelevant previous chat memory:\n${memoryHits.map((hit) => `${hit.role}: ${hit.content.slice(0, 1200)}`).join("\n\n")}`;
      const editing = aiMode === "edit" || aiMode === "agent";
      if (workspaceRoot) {
        const entries = await listDirectory(workspaceRoot, workspaceRoot).catch(() => []);
        context += `\n\nWorkspace root entries:\n${entries.slice(0, 300).map((entry) => `${entry.isDirectory ? "directory" : "file"}: ${entry.relativePath}`).join("\n")}`;
      }
      const agentMessages: ChatMessage[] = [
        { role: "system", content: workspaceRoot ? toolSystemPrompt(aiMode, agent.maxIterations) : editing ? editSystemPrompt(agent.maxIterations) : `You are OpenForge, a precise coding assistant. Current mode: ${aiMode}. Answer directly.` },
        ...next.slice(-16).map(({ role, content }) => ({ role, content } as ChatMessage)),
        ...(context ? [{ role: "user" as const, content: context }] : [])
      ];
      let envelope: AgentEnvelope;
      if (workspaceRoot) {
        try {
          envelope = await runWorkspaceAgent({ root: workspaceRoot, editing, maxIterations: agent.maxIterations, provider, messages: agentMessages });
        } catch (toolError) {
          const raw = await chatCompletion({ providerId: provider.providerId, baseUrl: provider.baseUrl, model: provider.model, workspaceRoot, localOnly: provider.localOnly, temperature: provider.temperature, maxTokens: provider.maxTokens, messages: [{ role: "system", content: editing ? editSystemPrompt(agent.maxIterations) : `Answer using the supplied workspace context. Tool calling was unavailable: ${String(toolError)}` }, ...agentMessages.slice(1)] });
          envelope = editing ? parseAgentEnvelope(raw) : { message: raw, changes: [] };
        }
      } else {
        const raw = await chatCompletion({ providerId: provider.providerId, baseUrl: provider.baseUrl, model: provider.model, workspaceRoot, localOnly: provider.localOnly, temperature: provider.temperature, maxTokens: provider.maxTokens, messages: agentMessages });
        envelope = editing ? parseAgentEnvelope(raw) : { message: raw, changes: [] };
      }
      let checkpointId: string | undefined;
      const before = new Map<string, string>();
      if (envelope.changes.length) {
        if (!workspaceRoot) throw new Error("Open a workspace before asking AI to change files");
        const safeChanges: WorkspaceChange[] = [];
        for (const change of envelope.changes) {
          const absolute = absolutePath(workspaceRoot, change.path);
          let previous: string | undefined;
          if (change.kind !== "mkdir") { try { previous = await readTextFile(workspaceRoot, absolute); before.set(change.path, previous); } catch { previous = undefined; } }
          const expectedHash = previous === undefined ? undefined : await hashText(previous);
          safeChanges.push(change.kind === "write" ? { ...change, expectedHash } : change.kind === "delete" ? { ...change, expectedHash } : change);
        }
        const applied = await applyWorkspaceChanges(workspaceRoot, safeChanges);
        checkpointId = applied.checkpointId;
        const assistant = await saveMessage({ conversationId: id, role: "assistant", content: envelope.message, checkpointId });
        persistEmbedding(assistant);
        const reviews = envelope.changes.flatMap((change) => {
          if (change.kind !== "write") return [];
          const oldContent = before.get(change.path) ?? "", path = absolutePath(workspaceRoot, change.path);
          return [{ id: crypto.randomUUID(), messageId: assistant.id, checkpointId: applied.checkpointId, path, before: oldContent, after: change.content, current: change.content, hunks: createHunks(oldContent, change.content) }];
        });
        addAiReviews(reviews);
        const firstWrite = envelope.changes.find((change): change is Extract<WorkspaceChange, { kind: "write" }> => change.kind === "write");
        if (firstWrite) await openFile(absolutePath(workspaceRoot, firstWrite.path), firstWrite.path.split(/[\\/]/).pop() || firstWrite.path);
        await reloadWorkspacePaths(applied.changes.map((change) => change.path));
        setMessages((items) => [...items, assistant]);
      } else {
        const assistant = await saveMessage({ conversationId: id, role: "assistant", content: envelope.message });
        persistEmbedding(assistant); setMessages((items) => [...items, assistant]);
      }
      setConversations(await listConversations(historyRoot));
      if (checkpointId) setStatus("AI changes applied — review them in the editor or revert this response");
    } catch (error) {
      const content = `Request failed: ${String(error)}`;
      setStatus(content);
      if (conversationId) { try { const failed = await saveMessage({ conversationId, role: "assistant", content }); setMessages((items) => [...items, failed]); } catch { /* history failure is already visible */ } }
    } finally { setBusy(false); }
  };

  return <aside className="ai-panel">
    <div className="ai-header"><div><Sparkles size={15} /><strong>OpenForge AI</strong></div><div><button title="Chat history" onClick={() => setHistoryOpen((value) => !value)}><History size={15} /></button><button title="New chat" onClick={newConversation}><Plus size={15} /></button><button onClick={toggleAi}><X size={15} /></button></div></div>
    {historyOpen && <div className="chat-history"><header><span>CHAT HISTORY</span><button onClick={newConversation}><Plus size={13} /> New</button></header>{conversations.map((conversation) => <div key={conversation.id} className={conversation.id === conversationId ? "active" : ""}><button onClick={() => void selectConversation(conversation.id)}><strong>{conversation.title}</strong><span>{new Date(conversation.updatedAt).toLocaleString()}</span></button><button title="Delete chat" onClick={() => void removeConversation(conversation.id)}><Trash2 size={12} /></button></div>)}</div>}
    <div className="mode-tabs">{(["ask", "edit", "agent", "plan"] as const).map((mode) => <button key={mode} className={aiMode === mode ? "active" : ""} onClick={() => setAiMode(mode)}>{mode}</button>)}</div>
    <div className="ai-context-wrap"><div className="ai-context-bar"><div>{contextMode === "codebase" ? <FolderSearch2 size={13} /> : <FileCode2 size={13} />}<span>{contextLabel}</span></div><button title="Select AI context" onClick={() => setContextOpen((value) => !value)}><ChevronDown size={13} /></button></div>{contextOpen && <div className="ai-context-menu"><button className={contextMode === "file" ? "active" : ""} disabled={!active} onClick={() => { setContextMode("file"); setContextOpen(false); }}><FileCode2 size={13} /> Active file <span>{active?.name ?? "None"}</span></button><button className={contextMode === "codebase" ? "active" : ""} onClick={() => { setContextMode("codebase"); setContextOpen(false); }}><FolderSearch2 size={13} /> Codebase index</button></div>}</div>
    <div className="chat-scroll">
      {!messages.length && <div className="chat-empty"><Bot size={24} /><strong>Build with OpenForge</strong><span>Ask, edit, create, delete, or reorganize files. Every AI write is reviewable and reversible.</span></div>}
      {messages.map((message) => <article key={message.id} className={`chat-message ${message.role}`}><div className="message-avatar">{message.role === "assistant" ? <Bot size={15} /> : "Y"}</div><div className="message-body"><ReactMarkdown>{message.content}</ReactMarkdown>{message.checkpointId && <div className="message-actions"><button disabled={Boolean(message.revertedAt)} onClick={() => void revert(message)}><RotateCcw size={12} />{message.revertedAt ? "Reverted" : "Revert changes"}</button></div>}</div></article>)}
      {busy && <div className="agent-progress"><span className="thinking-dot" /><span>Searching context and working…</span></div>}
      {status && <div className="ai-status">{status}</div>}
      {aiMode === "agent" && <div className="tool-preview"><div><Wrench size={14} /><strong>Agent permissions</strong></div><p>Writes are checkpointed and reviewable; commands {agent.approveCommands ? "require approval" : "are allowed"}. Maximum {agent.maxIterations} iterations.</p><div className="permission-row"><ShieldCheck size={14} /> {agent.checkpoints ? "Automatic checkpoints enabled" : "Checkpoints remain mandatory for AI writes"}</div></div>}
    </div>
    <div className="composer-wrap"><div className="composer"><textarea value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }} placeholder={aiMode === "agent" ? "Describe what to build…" : "Ask about your code…"} /><div className="composer-footer"><div><button title="Attach active file" disabled={!active} onClick={() => setContextMode("file")}><Paperclip size={15} /></button><button className={`context-pill ${contextMode === "codebase" ? "active" : ""}`} onClick={() => setContextMode((mode) => mode === "file" ? "codebase" : "file")}>@ {contextMode === "codebase" ? "Codebase" : "File"}</button></div><button className="send-button" onClick={() => void send()} disabled={!input.trim() || busy}>{busy ? <LoaderCircle className="spin" size={14} /> : <Send size={14} />}</button></div></div><div className="model-row"><button title="Open model settings" onClick={() => setSettingsOpen(true)}><span className="model-status" />{provider.model}<ChevronDown size={12} /></button><span>{provider.localOnly ? "Local-only" : "Remote endpoint"}</span></div></div>
  </aside>;
}

async function runWorkspaceAgent({ root, editing, maxIterations, provider, messages }: { root: string; editing: boolean; maxIterations: number; provider: ProviderSettings; messages: unknown[] }): Promise<AgentEnvelope> {
  const tools = workspaceTools(editing);
  const transcript = [...messages];
  let inspected = false;
  for (let iteration = 0; iteration < Math.min(Math.max(1, maxIterations), 25); iteration++) {
    const assistant = await agentCompletion({ providerId: provider.providerId, baseUrl: provider.baseUrl, model: provider.model, messages: transcript, tools, localOnly: provider.localOnly, temperature: provider.temperature, maxTokens: provider.maxTokens });
    transcript.push(assistant);
    const calls = assistant.tool_calls ?? [];
    if (!calls.length) {
      const content = assistant.content?.trim();
      if (!content) throw new Error("The model returned neither content nor workspace tool calls");
      const result = editing ? parseAgentEnvelope(content) : { message: content, changes: [] };
      if (editing && result.changes.length && !inspected) throw new Error("The model tried to edit without reading the workspace");
      return result;
    }
    for (const call of calls) {
      let output: unknown;
      try {
        const args = JSON.parse(call.function.arguments || "{}") as Record<string, unknown>;
        if (call.function.name === "submit_changes") {
          const changes = Array.isArray(args.changes) ? args.changes.filter(validChange) : [];
          if (!inspected) output = { error: "Inspect the workspace with list_directory, find_files, search_code, or read_file before submitting edits." };
          else if (!changes.length) output = { error: "submit_changes requires at least one valid change" };
          else return { message: typeof args.message === "string" ? args.message : `Prepared ${changes.length} workspace changes.`, changes };
        } else {
          output = await executeWorkspaceTool(root, call.function.name, args);
          inspected = true;
        }
      } catch (error) { output = { error: String(error) }; }
      transcript.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(output).slice(0, 70000) });
    }
  }
  throw new Error(`Agent reached the ${Math.min(Math.max(1, maxIterations), 25)}-iteration tool limit`);
}

async function executeWorkspaceTool(root: string, name: string, args: Record<string, unknown>) {
  if (name === "list_directory") {
    const requested = typeof args.path === "string" && args.path !== "." ? absolutePath(root, args.path) : root;
    const entries = await listDirectory(root, requested);
    return entries.slice(0, 2000).map((entry) => ({ path: entry.relativePath, type: entry.isDirectory ? "directory" : "file" }));
  }
  if (name === "read_file") {
    if (typeof args.path !== "string") throw new Error("read_file requires path");
    const content = await readTextFile(root, absolutePath(root, args.path));
    return { path: args.path, content: content.length > 60000 ? `${content.slice(0, 60000)}\n[truncated]` : content };
  }
  if (name === "find_files") {
    if (typeof args.query !== "string") throw new Error("find_files requires query");
    return (await findFiles(root, args.query, 200)).map((hit) => hit.relativePath);
  }
  if (name === "search_code") {
    if (typeof args.query !== "string") throw new Error("search_code requires query");
    return (await searchWorkspace(root, args.query)).slice(0, 100).map((hit) => ({ path: hit.relativePath, line: hit.line, column: hit.column, preview: hit.preview }));
  }
  throw new Error(`Unknown workspace tool: ${name}`);
}

function workspaceTools(editing: boolean) {
  const tools: unknown[] = [
    { type: "function", function: { name: "list_directory", description: "List files and folders in a workspace directory. Use '.' for the root.", parameters: { type: "object", properties: { path: { type: "string", description: "Workspace-relative directory path" } }, required: ["path"] } } },
    { type: "function", function: { name: "find_files", description: "Quickly find workspace file paths by fuzzy name or path.", parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } } },
    { type: "function", function: { name: "search_code", description: "Search text across Git-visible workspace files and return matching lines.", parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } } },
    { type: "function", function: { name: "read_file", description: "Read a UTF-8 workspace file. Always read relevant files before proposing edits.", parameters: { type: "object", properties: { path: { type: "string", description: "Workspace-relative file path" } }, required: ["path"] } } }
  ];
  if (editing) tools.push({ type: "function", function: { name: "submit_changes", description: "Finish the coding task with a reviewed atomic change set. Writes require complete file content.", parameters: { type: "object", properties: { message: { type: "string" }, changes: { type: "array", items: { type: "object", properties: { kind: { type: "string", enum: ["write", "delete", "mkdir"] }, path: { type: "string" }, content: { type: "string" } }, required: ["kind", "path"] } } }, required: ["message", "changes"] } } });
  return tools;
}

function toolSystemPrompt(mode: string, maxIterations: number) {
  const editing = mode === "edit" || mode === "agent";
  return `You are OpenForge in ${mode} mode with real workspace tools. Inspect directory structure and read relevant files before answering. Use find_files and search_code to locate code instead of guessing. ${editing ? "For coding requests, call submit_changes with complete file contents after inspection; use mkdir, write, and delete as needed. Never merely describe code that the user asked you to implement." : "Do not modify files in this mode."} Use only workspace-relative paths, never .git or .openforge. Stop within ${Math.min(Math.max(1, maxIterations), 25)} tool iterations.`;
}

function editSystemPrompt(maxIterations: number) {
  return `You are OpenForge in coding mode. Return ONLY valid JSON with this shape: {"message":"short summary","changes":[{"kind":"write","path":"relative/path","content":"complete new UTF-8 file content"},{"kind":"delete","path":"relative/path"},{"kind":"mkdir","path":"relative/folder"}]}. Use only relative workspace paths. Include complete file content for every write. Create folders before files when needed. Never edit .git or .openforge. Do not use markdown fences. Keep the change set focused and under 200 paths. Iteration limit: ${maxIterations}.`;
}

function parseAgentEnvelope(value: string): AgentEnvelope {
  const clean = value.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = clean.indexOf("{"), end = clean.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("The model did not return a structured edit response");
  const parsed = JSON.parse(clean.slice(start, end + 1)) as Partial<AgentEnvelope>;
  const changes = Array.isArray(parsed.changes) ? parsed.changes.filter(validChange) : [];
  return { message: typeof parsed.message === "string" && parsed.message.trim() ? parsed.message : changes.length ? `Applied ${changes.length} workspace changes.` : "No changes were proposed.", changes };
}

function validChange(change: unknown): change is WorkspaceChange {
  if (!change || typeof change !== "object") return false;
  const value = change as Record<string, unknown>;
  if (typeof value.path !== "string" || !value.path.trim()) return false;
  return value.kind === "delete" || value.kind === "mkdir" || (value.kind === "write" && typeof value.content === "string");
}

function absolutePath(root: string, relative: string) { return `${root.replace(/[\\/]+$/, "")}/${relative.replace(/^[\\/]+/, "")}`; }
async function hashText(text: string) { const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)); return `sha256:${Array.from(new Uint8Array(bytes), (value) => value.toString(16).padStart(2, "0")).join("")}`; }

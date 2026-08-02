import { useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { Bot, ChevronDown, FileCode2, FolderSearch2, History, LoaderCircle, Paperclip, Plus, RotateCcw, Send, ShieldCheck, Sparkles, Trash2, Wrench, X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { agentCompletion, applyWorkspaceChanges, chatCompletion, createConversation, createEmbeddings, deleteConversation, findFiles, listConversations, listDirectory, listMessages, markMessageReverted, pendingEmbeddingChunks, queryIndex, querySemanticIndex, readTextFile, rebuildIndex, restoreCheckpoint, saveCodeEmbeddings, saveMessage, searchChatHistory, searchWorkspace, setMessageEmbedding } from "../lib/bridge";
import { createHunks } from "../lib/diff";
import { selectActiveFile, useAppStore } from "../store";
import type { ChatMessage, Conversation, ProviderSettings, StoredMessage, WorkspaceChange } from "../types";

type AgentEnvelope = { message: string; changes: WorkspaceChange[] };
type AgentActivityState = "running" | "complete" | "failed" | "cancelled";
type AgentActivity = { id: number; label: string; state: AgentActivityState };
type AgentActivityReporter = (label: string, state?: AgentActivityState) => void;

function isWorkspaceSessionCurrent(root: string, session: number): boolean {
  const state = useAppStore.getState();
  return state.workspaceRoot === root && state.workspaceSession === session;
}

export function AiPanel() {
  const { aiMode, setAiMode, provider, agent, workspaceRoot, workspaceSession, openFile, toggleAi, setSettingsOpen, addAiReviews, clearAiReviews, reloadWorkspacePaths } = useAppStore(useShallow(({ aiMode, setAiMode, provider, agent, workspaceRoot, workspaceSession, openFile, toggleAi, setSettingsOpen, addAiReviews, clearAiReviews, reloadWorkspacePaths }) => ({ aiMode, setAiMode, provider, agent, workspaceRoot, workspaceSession, openFile, toggleAi, setSettingsOpen, addAiReviews, clearAiReviews, reloadWorkspacePaths })));
  const active = useAppStore(useShallow((state) => {
    const file = selectActiveFile(state);
    return file ? { path: file.path, name: file.name } : null;
  }));
  const historyRoot = workspaceRoot || "__global__";
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversationId, setConversationId] = useState<string>();
  const [messages, setMessages] = useState<StoredMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [activities, setActivities] = useState<AgentActivity[]>([]);
  const [contextMode, setContextMode] = useState<"file" | "codebase">("file");
  const [contextOpen, setContextOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const requestSequence = useRef(0);
  const activitySequence = useRef(0);
  const historySession = useRef<number | null>(null);
  const contextLabel = useMemo(() => contextMode === "codebase" ? "Entire codebase" : active?.name ?? "No active file", [active?.name, contextMode]);

  useEffect(() => {
    requestSequence.current += 1;
    const historyRequestId = requestSequence.current;
    historySession.current = null;
    setBusy(false);
    setConversations([]); setConversationId(undefined); setMessages([]); setStatus(""); setActivities([]);
    let current = true;
    void (async () => {
      try {
        const items = await listConversations(historyRoot);
        const first = items[0];
        const nextMessages = first ? await listMessages(first.id) : [];
        if (!current || requestSequence.current !== historyRequestId) return;
        historySession.current = workspaceSession;
        setConversations(items);
        setConversationId(first?.id);
        setMessages(nextMessages);
      } catch (error) {
        if (current) setStatus(`History unavailable: ${String(error)}`);
      }
    })();
    return () => { current = false; };
  }, [historyRoot, workspaceSession]);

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

  const embed = async (text: string, settings: ProviderSettings = provider) => {
    if (!settings.embeddingModel.trim()) return undefined;
    return (await createEmbeddings({ providerId: settings.providerId, baseUrl: settings.baseUrl, model: settings.embeddingModel, input: [text.slice(0, 24000)], localOnly: settings.localOnly }))[0];
  };
  const persistEmbedding = (message: StoredMessage) => { void embed(message.content).then((vector) => vector && setMessageEmbedding(message.id, vector)).catch(() => undefined); };

  const selectConversation = async (id: string) => {
    if (historySession.current !== workspaceSession) return;
    const requestId = ++requestSequence.current;
    const session = workspaceSession;
    setBusy(false); setConversationId(id); setHistoryOpen(false); setStatus(""); setActivities([]);
    const nextMessages = await listMessages(id);
    if (requestSequence.current === requestId && isWorkspaceSessionCurrent(workspaceRoot, session)) { historySession.current = session; setMessages(nextMessages); }
  };
  const newConversation = () => { requestSequence.current += 1; historySession.current = workspaceSession; setBusy(false); setConversationId(undefined); setMessages([]); setHistoryOpen(false); setStatus(""); setActivities([]); };
  const removeConversation = async (id: string) => {
    if (historySession.current !== workspaceSession) return;
    const requestId = ++requestSequence.current;
    const session = workspaceSession;
    setBusy(false); setActivities([]);
    await deleteConversation(id);
    if (requestSequence.current !== requestId || !isWorkspaceSessionCurrent(workspaceRoot, session)) return;
    const next = conversations.filter((item) => item.id !== id);
    setConversations(next);
    if (conversationId === id) {
      const nextId = next[0]?.id;
      const nextMessages = nextId ? await listMessages(nextId) : [];
      if (requestSequence.current !== requestId || !isWorkspaceSessionCurrent(workspaceRoot, session)) return;
      historySession.current = session; setConversationId(nextId); setMessages(nextMessages);
    }
  };

  const revert = async (message: StoredMessage) => {
    if (!message.checkpointId || message.revertedAt || historySession.current !== workspaceSession) return;
    const root = workspaceRoot;
    const session = workspaceSession;
    setStatus("Reverting AI changes…");
    try {
      const paths = await restoreCheckpoint(root, message.checkpointId);
      await markMessageReverted(message.id);
      if (!isWorkspaceSessionCurrent(root, session)) return;
      clearAiReviews(message.id);
      await reloadWorkspacePaths(paths);
      if (!isWorkspaceSessionCurrent(root, session)) return;
      setMessages((items) => items.map((item) => item.id === message.id ? { ...item, revertedAt: Date.now() } : item));
      setStatus(`Reverted ${paths.length} AI change${paths.length === 1 ? "" : "s"}`);
    } catch (error) { if (isWorkspaceSessionCurrent(root, session)) setStatus(String(error)); }
  };

  const send = async () => {
    if (!input.trim() || busy) return;
    const prompt = input.trim();
    const requestState = useAppStore.getState();
    const root = requestState.workspaceRoot;
    const session = requestState.workspaceSession;
    const requestId = ++requestSequence.current;
    const requestHistoryRoot = root || "__global__";
    const requestContextMode = contextMode;
    const requestMode = requestState.aiMode;
    const requestProvider = { ...requestState.provider };
    const requestAgent = { ...requestState.agent };
    const activeFile = selectActiveFile(requestState);
    const activeSnapshot = activeFile ? { path: activeFile.path, content: activeFile.content } : null;
    const historyReady = historySession.current === session;
    const requestMessages = historyReady ? messages : [];
    let id = historyReady ? conversationId : undefined;
    const isCurrentRequest = () => requestSequence.current === requestId && isWorkspaceSessionCurrent(root, session);
    const reportActivity: AgentActivityReporter = (label, state = "running") => {
      if (!isCurrentRequest()) return;
      const activity = { id: ++activitySequence.current, label: activityLabel(label), state };
      setActivities((items) => [...items.map((item, index) => index === items.length - 1 && item.state === "running" ? { ...item, state: "complete" as const } : item), activity].slice(-24));
    };
    setInput(""); setBusy(true); setStatus(""); setActivities([]);
    reportActivity("Planning workspace context");
    try {
      if (!id) {
        const conversation = await createConversation(requestHistoryRoot, prompt.slice(0, 80));
        if (!isCurrentRequest()) return;
        id = conversation.id; historySession.current = session; setConversationId(id); setConversations((items) => [conversation, ...items]);
      }
      const user = await saveMessage({ conversationId: id, role: "user", content: prompt });
      if (!isCurrentRequest()) return;
      persistEmbedding(user);
      const next = [...requestMessages, user]; setMessages(next);

      reportActivity(requestContextMode === "codebase" ? "Searching indexed code and chat context" : "Reading active editor context");
      const lexicalContext = requestContextMode === "codebase" && root ? queryIndex(root, prompt, 12).catch(() => []) : Promise.resolve([]);
      const queryVector = await Promise.race([embed(prompt, requestProvider).catch(() => undefined), new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 1400))]);
      const [lexicalHits, semanticHits, memoryHits] = await Promise.all([lexicalContext, queryVector && root && requestContextMode === "codebase" ? querySemanticIndex(root, queryVector, 8).catch(() => []) : Promise.resolve([]), searchChatHistory(requestHistoryRoot, prompt, queryVector, 8).catch(() => [])]);
      if (!isCurrentRequest()) return;
      const codeHits = [...semanticHits, ...lexicalHits].filter((hit) => !isSensitiveWorkspacePath(hit.relativePath)).filter((hit, index, items) => items.findIndex((item) => item.relativePath === hit.relativePath && item.line === hit.line) === index).slice(0, 12);
      let context = activeSnapshot && requestContextMode === "file" && !isSensitiveWorkspacePath(activeSnapshot.path) ? `Active file: ${activeSnapshot.path}\n\n${activeSnapshot.content.slice(0, 24000)}` : "";
      if (codeHits.length) context += `\n\nFast code search results:\n${codeHits.map((hit) => `${hit.relativePath}:${hit.line}\n${hit.preview}`).join("\n\n")}`;
      if (memoryHits.length) context += `\n\nRelevant previous chat memory:\n${memoryHits.map((hit) => `${hit.role}: ${hit.content.slice(0, 1200)}`).join("\n\n")}`;
      const editing = requestMode === "edit" || requestMode === "agent";
      if (root) {
        reportActivity("Reading workspace structure");
        const entries = await listDirectory(root, root).catch(() => []);
        if (!isCurrentRequest()) return;
        context += `\n\nWorkspace root entries:\n${entries.slice(0, 300).map((entry) => `${entry.isDirectory ? "directory" : "file"}: ${entry.relativePath}`).join("\n")}`;
      }
      const agentMessages: ChatMessage[] = [
        { role: "system", content: root ? toolSystemPrompt(requestMode, requestAgent.maxIterations) : editing ? editSystemPrompt(requestAgent.maxIterations) : `You are OpenForge, a precise coding assistant. Current mode: ${requestMode}. Answer directly.` },
        ...next.slice(-16).map(({ role, content }) => ({ role, content } as ChatMessage)),
        ...(context ? [{ role: "user" as const, content: context }] : [])
      ];
      let envelope: AgentEnvelope;
      if (root) {
        try {
          envelope = await runWorkspaceAgent({ root, editing, maxIterations: requestAgent.maxIterations, provider: requestProvider, messages: agentMessages, onActivity: reportActivity });
        } catch (toolError) {
          if (!isCurrentRequest()) return;
          reportActivity("Planning from available workspace context");
          const raw = await chatCompletion({ providerId: requestProvider.providerId, baseUrl: requestProvider.baseUrl, model: requestProvider.model, workspaceRoot: root, localOnly: requestProvider.localOnly, temperature: requestProvider.temperature, maxTokens: requestProvider.maxTokens, messages: [{ role: "system", content: editing ? editSystemPrompt(requestAgent.maxIterations) : `Answer using the supplied workspace context. Tool calling was unavailable: ${String(toolError)}` }, ...agentMessages.slice(1)] });
          envelope = editing ? parseAgentEnvelope(raw) : { message: raw, changes: [] };
        }
      } else {
        reportActivity("Planning response");
        const raw = await chatCompletion({ providerId: requestProvider.providerId, baseUrl: requestProvider.baseUrl, model: requestProvider.model, workspaceRoot: root, localOnly: requestProvider.localOnly, temperature: requestProvider.temperature, maxTokens: requestProvider.maxTokens, messages: agentMessages });
        envelope = editing ? parseAgentEnvelope(raw) : { message: raw, changes: [] };
      }
      if (!isCurrentRequest()) return;
      if (envelope.changes.length) reportActivity(`Preparing ${envelope.changes.length} file change${envelope.changes.length === 1 ? "" : "s"}`);
      if (envelope.changes.length && requestAgent.approveWrites && !window.confirm(changeApprovalPrompt(envelope.changes))) {
        const content = `${envelope.message}\n\nChanges were not applied.`;
        setStatus("Changes were not applied");
        reportActivity("Cancelled", "cancelled");
        try {
          const assistant = await saveMessage({ conversationId: id, role: "assistant", content });
          if (!isCurrentRequest()) return;
          persistEmbedding(assistant); setMessages((items) => [...items, assistant]);
          const nextConversations = await listConversations(requestHistoryRoot);
          if (isCurrentRequest()) setConversations(nextConversations);
        } catch (historyError) {
          if (isCurrentRequest()) setStatus(`Changes were not applied. History unavailable: ${String(historyError)}`);
        }
        return;
      }
      let checkpointId: string | undefined;
      const before = new Map<string, string>();
      if (envelope.changes.length) {
        if (!root) throw new Error("Open a workspace before asking AI to change files");
        const safeChanges: WorkspaceChange[] = [];
        for (const change of envelope.changes) {
          const absolute = absolutePath(root, change.path);
          let previous: string | undefined;
          if (change.kind !== "mkdir") { try { previous = await readTextFile(root, absolute); before.set(change.path, previous); } catch { previous = undefined; } }
          if (!isCurrentRequest()) return;
          const expectedHash = previous === undefined ? undefined : await hashText(previous);
          safeChanges.push(change.kind === "write" ? { ...change, expectedHash } : change.kind === "delete" ? { ...change, expectedHash } : change);
        }
        if (!isCurrentRequest()) return;
        reportActivity(`Editing ${safeChanges.length} file${safeChanges.length === 1 ? "" : "s"}`);
        const applied = await applyWorkspaceChanges(root, safeChanges);
        checkpointId = applied.checkpointId;
        const assistant = await saveMessage({ conversationId: id, role: "assistant", content: envelope.message, checkpointId });
        persistEmbedding(assistant);
        if (!isCurrentRequest()) return;
        const reviews = envelope.changes.flatMap((change) => {
          if (change.kind !== "write") return [];
          const oldContent = before.get(change.path) ?? "", path = absolutePath(root, change.path);
          return [{ id: crypto.randomUUID(), messageId: assistant.id, checkpointId: applied.checkpointId, path, before: oldContent, after: change.content, current: change.content, hunks: createHunks(oldContent, change.content) }];
        });
        addAiReviews(reviews);
        const firstWrite = envelope.changes.find((change): change is Extract<WorkspaceChange, { kind: "write" }> => change.kind === "write");
        if (firstWrite) await openFile(absolutePath(root, firstWrite.path), firstWrite.path.split(/[\\/]/).pop() || firstWrite.path);
        if (!isCurrentRequest()) return;
        await reloadWorkspacePaths(applied.changes.map((change) => change.path));
        if (!isCurrentRequest()) return;
        setMessages((items) => [...items, assistant]);
      } else {
        const assistant = await saveMessage({ conversationId: id, role: "assistant", content: envelope.message });
        if (!isCurrentRequest()) return;
        persistEmbedding(assistant); setMessages((items) => [...items, assistant]);
      }
      const nextConversations = await listConversations(requestHistoryRoot);
      if (!isCurrentRequest()) return;
      setConversations(nextConversations);
      if (checkpointId) setStatus("AI changes applied — review them in the editor or revert this response");
      reportActivity("Completed", "complete");
    } catch (error) {
      if (!isCurrentRequest()) return;
      reportActivity("Failed", "failed");
      const content = `Request failed: ${String(error)}`;
      setStatus(content);
      if (id) { try { const failed = await saveMessage({ conversationId: id, role: "assistant", content }); if (isCurrentRequest()) setMessages((items) => [...items, failed]); } catch { /* history failure is already visible */ } }
    } finally { if (requestSequence.current === requestId) setBusy(false); }
  };

  const currentActivity = activities.at(-1);
  return <aside className="ai-panel">
    <div className="ai-header"><div><Sparkles size={15} /><strong>OpenForge AI</strong></div><div><button title="Chat history" onClick={() => setHistoryOpen((value) => !value)}><History size={15} /></button><button title="New chat" onClick={newConversation}><Plus size={15} /></button><button onClick={toggleAi}><X size={15} /></button></div></div>
    {historyOpen && <div className="chat-history"><header><span>CHAT HISTORY</span><button onClick={newConversation}><Plus size={13} /> New</button></header>{conversations.map((conversation) => <div key={conversation.id} className={conversation.id === conversationId ? "active" : ""}><button onClick={() => void selectConversation(conversation.id)}><strong>{conversation.title}</strong><span>{new Date(conversation.updatedAt).toLocaleString()}</span></button><button title="Delete chat" onClick={() => void removeConversation(conversation.id)}><Trash2 size={12} /></button></div>)}</div>}
    <div className="mode-tabs">{(["ask", "edit", "agent", "plan"] as const).map((mode) => <button key={mode} className={aiMode === mode ? "active" : ""} onClick={() => setAiMode(mode)}>{mode}</button>)}</div>
    <div className="ai-context-wrap"><div className="ai-context-bar"><div>{contextMode === "codebase" ? <FolderSearch2 size={13} /> : <FileCode2 size={13} />}<span>{contextLabel}</span></div><button title="Select AI context" onClick={() => setContextOpen((value) => !value)}><ChevronDown size={13} /></button></div>{contextOpen && <div className="ai-context-menu"><button className={contextMode === "file" ? "active" : ""} disabled={!active} onClick={() => { setContextMode("file"); setContextOpen(false); }}><FileCode2 size={13} /> Active file <span>{active?.name ?? "None"}</span></button><button className={contextMode === "codebase" ? "active" : ""} onClick={() => { setContextMode("codebase"); setContextOpen(false); }}><FolderSearch2 size={13} /> Codebase index</button></div>}</div>
    <div className="chat-scroll">
      {!messages.length && <div className="chat-empty"><Bot size={24} /><strong>Build with OpenForge</strong><span>Ask, edit, create, delete, or reorganize files. Every AI write is reviewable and reversible.</span></div>}
      {messages.map((message) => <article key={message.id} className={`chat-message ${message.role}`}><div className="message-avatar">{message.role === "assistant" ? <Bot size={15} /> : "Y"}</div><div className="message-body"><ReactMarkdown>{message.content}</ReactMarkdown>{message.checkpointId && <div className="message-actions"><button disabled={Boolean(message.revertedAt)} onClick={() => void revert(message)}><RotateCcw size={12} />{message.revertedAt ? "Reverted" : "Revert changes"}</button></div>}</div></article>)}
      {currentActivity && <section className="agent-trace" aria-label="Agent activity"><header><strong>Activity</strong><span role="status" aria-live="polite" aria-atomic="true" aria-label={`${activityStateLabel(currentActivity.state)}: ${currentActivity.label}`}>{activityStateLabel(currentActivity.state)}</span></header><ol>{activities.map((activity) => <li key={activity.id} className={activity.state} aria-label={`${activityStateLabel(activity.state)}: ${activity.label}`} aria-current={activity.state === "running" ? "step" : undefined}><span className="agent-step-marker" aria-hidden="true">{activity.state === "running" ? <LoaderCircle className="spin" size={11} /> : activity.state === "complete" ? "✓" : activity.state === "cancelled" ? "–" : "×"}</span><span>{activity.label}</span></li>)}</ol></section>}
      {status && <div className="ai-status">{status}</div>}
      {aiMode === "agent" && <div className="tool-preview"><div><Wrench size={14} /><strong>Agent permissions</strong></div><p>Writes {agent.approveWrites ? "require approval" : "apply automatically"} and remain checkpointed and reviewable. Shell commands are unavailable in this preview. Maximum {agent.maxIterations} iterations.</p><div className="permission-row"><ShieldCheck size={14} /> {agent.checkpoints ? "Automatic checkpoints enabled" : "Checkpoints remain mandatory for AI writes"}</div></div>}
    </div>
    <div className="composer-wrap"><div className="composer"><textarea value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }} placeholder={aiMode === "agent" ? "Describe what to build…" : "Ask about your code…"} /><div className="composer-footer"><div><button title="Attach active file" disabled={!active} onClick={() => setContextMode("file")}><Paperclip size={15} /></button><button className={`context-pill ${contextMode === "codebase" ? "active" : ""}`} onClick={() => setContextMode((mode) => mode === "file" ? "codebase" : "file")}>@ {contextMode === "codebase" ? "Codebase" : "File"}</button></div><button className="send-button" onClick={() => void send()} disabled={!input.trim() || busy}>{busy ? <LoaderCircle className="spin" size={14} /> : <Send size={14} />}</button></div></div><div className="model-row"><button title="Open model settings" onClick={() => setSettingsOpen(true)}><span className="model-status" />{provider.model}<ChevronDown size={12} /></button><span>{provider.localOnly ? "Local-only" : "Remote endpoint"}</span></div></div>
  </aside>;
}

async function runWorkspaceAgent({ root, editing, maxIterations, provider, messages, onActivity }: { root: string; editing: boolean; maxIterations: number; provider: ProviderSettings; messages: unknown[]; onActivity: AgentActivityReporter }): Promise<AgentEnvelope> {
  const tools = workspaceTools(editing);
  const transcript = [...messages];
  let inspected = false;
  for (let iteration = 0; iteration < Math.min(Math.max(1, maxIterations), 25); iteration++) {
    onActivity("Planning next action");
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
          onActivity(`Preparing ${changes.length || "proposed"} file change${changes.length === 1 ? "" : "s"}`);
          if (!inspected) output = { error: "Inspect the workspace with list_directory, find_files, search_code, or read_file before submitting edits." };
          else if (!changes.length) output = { error: "submit_changes requires at least one valid change" };
          else return { message: typeof args.message === "string" ? args.message : `Prepared ${changes.length} workspace changes.`, changes };
        } else {
          onActivity(toolActivityLabel(call.function.name, args));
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
    if (isSensitiveWorkspacePath(args.path)) throw new Error("read_file cannot expose secret files to the model");
    const content = await readTextFile(root, absolutePath(root, args.path));
    return { path: args.path, content: content.length > 60000 ? `${content.slice(0, 60000)}\n[truncated]` : content };
  }
  if (name === "find_files") {
    if (typeof args.query !== "string") throw new Error("find_files requires query");
    return (await findFiles(root, args.query, 200)).map((hit) => hit.relativePath).filter((path) => !isSensitiveWorkspacePath(path));
  }
  if (name === "search_code") {
    if (typeof args.query !== "string") throw new Error("search_code requires query");
    return (await searchWorkspace(root, args.query)).filter((hit) => !isSensitiveWorkspacePath(hit.relativePath)).slice(0, 100).map((hit) => ({ path: hit.relativePath, line: hit.line, column: hit.column, preview: hit.preview }));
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

function activityLabel(value: string) { return value.replace(/\s+/g, " ").trim().slice(0, 120) || "Working"; }
function activityStateLabel(state?: AgentActivityState) { return state === "failed" ? "Failed" : state === "cancelled" ? "Cancelled" : state === "complete" ? "Done" : "Running"; }
function activityDetail(value: unknown) { return typeof value === "string" ? activityLabel(value) : "workspace"; }
function toolActivityLabel(name: string, args: Record<string, unknown>) {
  if (name === "list_directory") return `Reading directory ${activityDetail(args.path)}`;
  if (name === "read_file") return `Reading ${activityDetail(args.path)}`;
  if (name === "find_files") return `Searching files for ${activityDetail(args.query)}`;
  if (name === "search_code") return `Searching code for ${activityDetail(args.query)}`;
  return "Reading workspace context";
}
function changeApprovalPrompt(changes: WorkspaceChange[]) {
  const paths = changes.slice(0, 12).map((change) => `• ${change.kind}: ${activityLabel(change.path)}`).join("\n");
  const remaining = changes.length > 12 ? `\n• ${changes.length - 12} more` : "";
  return `OpenForge wants to change ${changes.length} file${changes.length === 1 ? "" : "s"}:\n\n${paths}${remaining}\n\nApply these changes?`;
}
function isSensitiveWorkspacePath(path: string) {
  const parts = path.replace(/\\/g, "/").toLowerCase().split("/");
  if (parts.some((part) => [".git", ".openforge", ".ssh", ".aws"].includes(part))) return true;
  const name = parts.at(-1) ?? "";
  return name === ".env" || name.startsWith(".env.") || [".npmrc", ".pypirc", ".netrc", "_netrc", ".git-credentials", "credentials", "credentials.json", "credentials.toml", "secrets.json", "secrets.yaml", "secrets.yml", "secrets.toml"].includes(name) || /^client_secret(?:_[^/]*)?\.json$/i.test(name) || name.startsWith("id_rsa") || name.startsWith("id_ed25519") || /\.(?:pem|key|p12|pfx|jks|keystore)$/i.test(name);
}

function absolutePath(root: string, relative: string) { return `${root.replace(/[\\/]+$/, "")}/${relative.replace(/^[\\/]+/, "")}`; }
async function hashText(text: string) { const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)); return `sha256:${Array.from(new Uint8Array(bytes), (value) => value.toString(16).padStart(2, "0")).join("")}`; }

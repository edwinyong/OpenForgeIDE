import { useEffect, useState } from "react";
import { Bot, Check, ChevronRight, Code2, Cpu, ExternalLink, Github, KeyRound, LoaderCircle, Plus, Search, Server, Settings2, ShieldCheck, Trash2, X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { deleteProviderSecret, getWorkspaceTrust, hasProviderSecret, listMcpServers, listModels, openExternal, saveGithubSecret, saveMcpServers, saveProviderSecret, searchMcpRegistry, setWorkspaceTrust, type CommunityMcpServer, type McpServer } from "../lib/bridge";
import { useAppStore } from "../store";

type Section = "general" | "editor" | "models" | "mcp" | "agent" | "github" | "security";
const sections = [
  { id: "general", label: "General", icon: Settings2 },
  { id: "editor", label: "Editor", icon: Code2 },
  { id: "models", label: "Models & API", icon: Cpu },
  { id: "mcp", label: "MCP Servers", icon: Server },
  { id: "agent", label: "Agent", icon: Bot },
  { id: "github", label: "GitHub", icon: Github },
  { id: "security", label: "Privacy & Security", icon: ShieldCheck }
] as const;

export function SettingsModal() {
  const { settingsOpen, setSettingsOpen, provider, providerProfiles, editor, workbench, agent, updateProvider, saveProviderProfile, selectProviderProfile, removeProviderProfile, updateEditor, updateWorkbench, updateAgent, workspaceRoot } = useAppStore(useShallow(({ settingsOpen, setSettingsOpen, provider, providerProfiles, editor, workbench, agent, updateProvider, saveProviderProfile, selectProviderProfile, removeProviderProfile, updateEditor, updateWorkbench, updateAgent, workspaceRoot }) => ({ settingsOpen, setSettingsOpen, provider, providerProfiles, editor, workbench, agent, updateProvider, saveProviderProfile, selectProviderProfile, removeProviderProfile, updateEditor, updateWorkbench, updateAgent, workspaceRoot })));
  const [section, setSection] = useState<Section>("models");
  const [models, setModels] = useState<string[]>([]);
  const [servers, setServers] = useState<McpServer[]>([]);
  const [githubToken, setGithubToken] = useState("");
  const [status, setStatus] = useState("");
  const [trusted, setTrusted] = useState(false);
  const [secretSaved, setSecretSaved] = useState(false);
  const [mcpTab, setMcpTab] = useState<"configured" | "community">("configured");
  const [communityQuery, setCommunityQuery] = useState("");
  const [community, setCommunity] = useState<CommunityMcpServer[]>([]);
  const [communityLoading, setCommunityLoading] = useState(false);

  useEffect(() => {
    if (settingsOpen && workspaceRoot) void listMcpServers(workspaceRoot).then(setServers).catch(() => setServers([]));
  }, [settingsOpen, workspaceRoot]);
  useEffect(() => { if (settingsOpen && workspaceRoot) void getWorkspaceTrust(workspaceRoot).then((value) => setTrusted(value.trusted)).catch(() => setTrusted(false)); }, [settingsOpen, workspaceRoot]);
  useEffect(() => {
    if (!settingsOpen || !provider.providerId) return setSecretSaved(false);
    void hasProviderSecret(provider.providerId).then(setSecretSaved).catch(() => setSecretSaved(false));
  }, [provider.providerId, settingsOpen]);
  useEffect(() => {
    if (!settingsOpen || section !== "mcp" || mcpTab !== "community") return;
    let active = true;
    const timer = setTimeout(() => {
      setCommunityLoading(true);
      void searchMcpRegistry(communityQuery).then((items) => { if (active) setCommunity(items); }).catch((error) => { if (active) { setCommunity([]); setStatus(`Registry unavailable · ${String(error)}`); } }).finally(() => { if (active) setCommunityLoading(false); });
    }, communityQuery.trim() ? 300 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [communityQuery, mcpTab, section, settingsOpen]);
  if (!settingsOpen) return null;

  const saveProvider = async (): Promise<boolean> => {
    if (!provider.providerId.trim() || !provider.baseUrl.trim() || !provider.model.trim()) { setStatus("Provider ID, base URL, and model are required"); return false; }
    setStatus("Saving provider…");
    try {
      if (provider.apiKeyDraft) { await saveProviderSecret(provider.providerId, provider.apiKeyDraft); setSecretSaved(true); }
      saveProviderProfile(); updateProvider({ apiKeyDraft: "" }); setStatus("Provider and model saved"); return true;
    } catch (error) { setStatus(`Save failed · ${String(error)}`); return false; }
  };
  const testProvider = async () => {
    if (!await saveProvider()) return;
    setStatus("Connecting…");
    try {
      const available = await listModels(provider.providerId, provider.baseUrl);
      setModels(available); setStatus(`Connected · ${available.length} models found`);
    } catch (error) { setStatus(`Connection failed · ${String(error)}`); }
  };
  const saveMcp = async () => {
    if (!workspaceRoot) return setStatus("Open a workspace before saving MCP servers");
    await saveMcpServers(workspaceRoot, servers); setStatus("MCP configuration saved");
  };
  const saveGithub = async () => {
    if (!githubToken) return;
    await saveGithubSecret(githubToken); setGithubToken(""); setStatus("GitHub token stored in the OS credential vault");
  };
  const clearProviderKey = async () => {
    await deleteProviderSecret(provider.providerId); setSecretSaved(false); updateProvider({ apiKeyDraft: "" }); setStatus("API key removed from the OS credential vault");
  };
  const removeCurrentProvider = async () => {
    await deleteProviderSecret(provider.providerId); removeProviderProfile(provider.providerId); setSecretSaved(false); setStatus("Saved provider and API key removed");
  };
  const addCommunityServer = async (item: CommunityMcpServer) => {
    if (!workspaceRoot) return setStatus("Open a workspace before adding an MCP server");
    if (!item.installable) return setStatus("This server needs a transport OpenForge cannot configure automatically");
    const next = [...servers.filter((server) => server.id !== item.id), { id: item.id, command: item.command, args: item.args, env: item.env, enabled: false }];
    await saveMcpServers(workspaceRoot, next); setServers(next); setMcpTab("configured");
    setStatus(item.requiredInputs.length ? `Added ${item.title} disabled · complete: ${item.requiredInputs.join(", ")}` : `Added ${item.title} disabled for review`);
  };

  return <div className="settings-workbench">
    <header className="settings-title"><div><Settings2 size={17} /><strong>OpenForge Settings</strong></div><button onClick={() => setSettingsOpen(false)}><X size={18} /></button></header>
    <aside className="settings-nav">
      <div className="settings-nav-label">SETTINGS</div>
      {sections.map(({ id, label, icon: Icon }) => <button key={id} className={section === id ? "active" : ""} onClick={() => { setSection(id); setStatus(""); }}><Icon size={15} /><span>{label}</span><ChevronRight size={13} /></button>)}
      <div className="settings-version">OpenForge 0.1.0<br />Electron + Rust core</div>
    </aside>
    <main className="settings-page">
      {section === "general" && <SettingsSection title="General" description="Control startup and workbench behavior.">
        <Toggle title="Restore workspace on startup" description="Reopen your last trusted workspace." checked={workbench.restoreWorkspace} onChange={(value) => updateWorkbench({ restoreWorkspace: value })} />
        <Toggle title="Confirm before quitting" description="Warn before closing the desktop window." checked={workbench.confirmBeforeClose} onChange={(value) => updateWorkbench({ confirmBeforeClose: value })} />
      </SettingsSection>}
      {section === "editor" && <SettingsSection title="Editor" description="Tune Monaco without changing project files.">
        <Field label="Font family"><input value={editor.fontFamily} onChange={(event) => updateEditor({ fontFamily: event.target.value })} /></Field>
        <div className="settings-grid"><Field label="Font size"><input type="number" min="8" max="40" value={editor.fontSize} onChange={(event) => updateEditor({ fontSize: Number(event.target.value) })} /></Field><Field label="Tab size"><input type="number" min="1" max="16" value={editor.tabSize} onChange={(event) => updateEditor({ tabSize: Number(event.target.value) })} /></Field></div>
        <Toggle title="Minimap" description="Show a document overview on the right edge." checked={editor.minimap} onChange={(value) => updateEditor({ minimap: value })} />
        <Toggle title="Sticky scroll" description="Keep enclosing scopes visible while scrolling." checked={editor.stickyScroll} onChange={(value) => updateEditor({ stickyScroll: value })} />
        <Toggle title="Format on save" description="Run the configured Monaco formatter before saving." checked={editor.formatOnSave} onChange={(value) => updateEditor({ formatOnSave: value })} />
      </SettingsSection>}
      {section === "models" && <SettingsSection title="Models & API" description="Connect any OpenAI-compatible cloud or local coding model.">
        <div className="provider-toolbar"><select value={providerProfiles.some((profile) => profile.providerId === provider.providerId) ? provider.providerId : ""} onChange={(event) => { if (event.target.value) selectProviderProfile(event.target.value); }}><option value="">Unsaved provider</option>{providerProfiles.map((profile) => <option key={profile.providerId} value={profile.providerId}>{profile.providerId} · {profile.model}</option>)}</select><button className="settings-secondary" onClick={() => updateProvider({ providerId: "", baseUrl: "https://api.openai.com/v1", model: "", embeddingModel: "text-embedding-3-small", apiKeyDraft: "", localOnly: false, temperature: 0.2, maxTokens: 8192 })}><Plus size={13} /> New</button>{providerProfiles.some((profile) => profile.providerId === provider.providerId) && <button className="settings-secondary danger-text" onClick={() => void removeCurrentProvider()}><Trash2 size={13} /> Delete</button>}</div>
        <div className="provider-banner"><div className="provider-logo"><Cpu size={21} /></div><div><strong>{provider.model || "No model selected"}</strong><span>{provider.baseUrl}</span></div><span className={`connected-pill ${secretSaved ? "" : "neutral"}`}>{secretSaved ? "Key secured" : "No key"}</span></div>
        <Field label="Provider ID"><input value={provider.providerId} onChange={(event) => updateProvider({ providerId: event.target.value })} /></Field>
        <Field label="Base URL"><input value={provider.baseUrl} onChange={(event) => updateProvider({ baseUrl: event.target.value })} placeholder="http://127.0.0.1:11434/v1" /></Field>
        <Field label="Model"><input list="available-models" value={provider.model} onChange={(event) => updateProvider({ model: event.target.value })} /><datalist id="available-models">{models.map((model) => <option key={model}>{model}</option>)}</datalist></Field>
        <Field label="Embedding model"><input value={provider.embeddingModel} onChange={(event) => updateProvider({ embeddingModel: event.target.value })} placeholder="nomic-embed-text or text-embedding-3-small" /></Field>
        <Field label="API key"><div className="api-key-row"><input type="password" value={provider.apiKeyDraft} onChange={(event) => updateProvider({ apiKeyDraft: event.target.value })} placeholder={secretSaved ? "Saved securely · enter a new key to replace it" : "Stored in the OS credential vault"} />{secretSaved && <button className="settings-secondary danger-text" onClick={() => void clearProviderKey()}>Remove key</button>}</div></Field>
        <div className="settings-grid"><Field label="Temperature"><input type="number" min="0" max="2" step="0.1" value={provider.temperature} onChange={(event) => updateProvider({ temperature: Number(event.target.value) })} /></Field><Field label="Maximum output tokens"><input type="number" min="256" step="256" value={provider.maxTokens} onChange={(event) => updateProvider({ maxTokens: Number(event.target.value) })} /></Field></div>
        <Toggle title="Local-only mode" description="Block model requests to non-localhost endpoints." checked={provider.localOnly} onChange={(checked) => updateProvider({ localOnly: checked })} />
        <div className="settings-actions start"><button className="settings-primary" onClick={() => void saveProvider()}><Check size={14} /> Save provider</button><button className="settings-secondary" onClick={() => void testProvider()}>Test connection</button></div>
      </SettingsSection>}
      {section === "mcp" && <SettingsSection title="MCP Servers" description="Configure workspace tools or discover servers from the official community registry.">
        <div className="mcp-tabs"><button className={mcpTab === "configured" ? "active" : ""} onClick={() => setMcpTab("configured")}>Configured <span>{servers.length}</span></button><button className={mcpTab === "community" ? "active" : ""} onClick={() => setMcpTab("community")}>Community Registry</button></div>
        {mcpTab === "configured" && <>
          <div className="settings-callout"><ShieldCheck size={16} /><span>Community servers are added disabled. Review commands, arguments, environment values, and permissions before enabling them.</span></div>
          {!workspaceRoot && <div className="settings-empty"><Server size={24} /><span>Open a workspace to configure MCP servers.</span></div>}
          {workspaceRoot && <div className="mcp-list">{servers.map((server, index) => <div className="mcp-config-card" key={`${server.id}-${index}`}>
            <div className="mcp-card-head"><input value={server.id} onChange={(event) => setServers((items) => items.map((item, i) => i === index ? { ...item, id: event.target.value } : item))} placeholder="server-name" /><label><input type="checkbox" checked={server.enabled} onChange={(event) => setServers((items) => items.map((item, i) => i === index ? { ...item, enabled: event.target.checked } : item))} /> Enabled</label><button title="Remove server" onClick={() => setServers((items) => items.filter((_, i) => i !== index))}><Trash2 size={14} /></button></div>
            <div className="mcp-command-grid"><Field label="Command"><input value={server.command} onChange={(event) => setServers((items) => items.map((item, i) => i === index ? { ...item, command: event.target.value } : item))} placeholder="npx" /></Field><Field label="Arguments"><input value={server.args.join(" ")} onChange={(event) => setServers((items) => items.map((item, i) => i === index ? { ...item, args: splitArguments(event.target.value) } : item))} placeholder="-y @server/package" /></Field></div>
            <Field label="Environment · saved in workspace config, one KEY=value per line"><textarea value={environmentText(server.env)} onChange={(event) => setServers((items) => items.map((item, i) => i === index ? { ...item, env: parseEnvironment(event.target.value) } : item))} placeholder="API_TOKEN=\nWORKSPACE_ROOT=C:\\project" /></Field>
          </div>)}</div>}
          {workspaceRoot && <div className="settings-actions"><button className="settings-secondary" onClick={() => setServers((items) => [...items, { id: "", command: "", args: [], env: {}, enabled: false }])}><Plus size={14} /> Add manually</button><button className="settings-primary" onClick={() => void saveMcp()}><Check size={14} /> Save MCP</button></div>}
        </>}
        {mcpTab === "community" && <>
          <div className="registry-search"><Search size={15} /><input autoFocus value={communityQuery} onChange={(event) => setCommunityQuery(event.target.value)} placeholder="Search the official MCP Registry" />{communityLoading && <LoaderCircle className="spin" size={14} />}</div>
          <div className="community-list">{!communityLoading && community.length === 0 && <div className="settings-empty"><Server size={24} /><span>No community servers found.</span></div>}{community.map((item) => { const added = servers.some((server) => server.id === item.id); return <article className="community-card" key={item.id}><div><strong>{item.title}</strong><span>{item.id} · {item.version}</span><p>{item.description}</p>{item.requiredInputs.length > 0 && <small>Setup required: {item.requiredInputs.join(", ")}</small>}</div><div>{item.sourceUrl && <button title="View source" onClick={() => void openExternal(item.sourceUrl!)}><ExternalLink size={13} /></button>}<button className="settings-primary" disabled={!workspaceRoot || !item.installable || added} onClick={() => void addCommunityServer(item)}>{added ? "Added" : item.installable ? "Add" : "Manual setup"}</button></div></article>; })}</div>
        </>}
      </SettingsSection>}
      {section === "agent" && <SettingsSection title="Agent" description="Control what autonomous coding sessions can do.">
        <Toggle title="Require approval for writes" description="Review patches before the agent changes files." checked={agent.approveWrites} onChange={(value) => updateAgent({ approveWrites: value })} />
        <Toggle title="Require approval for commands" description="Review shell commands before execution." checked={agent.approveCommands} onChange={(value) => updateAgent({ approveCommands: value })} />
        <Toggle title="Create automatic checkpoints" description="Save recoverable file state before applying changes." checked={agent.checkpoints} onChange={(value) => updateAgent({ checkpoints: value })} />
        <Field label="Maximum tool iterations"><input type="number" min="1" max="100" value={agent.maxIterations} onChange={(event) => updateAgent({ maxIterations: Number(event.target.value) })} /></Field>
      </SettingsSection>}
      {section === "github" && <SettingsSection title="GitHub" description="Connect pull requests, issues, reviews, Actions, and remote repositories.">
        <div className="github-card"><Github size={28} /><div><strong>GitHub personal access token</strong><span>Use a fine-grained token scoped only to repositories you work with.</span></div></div>
        <Field label="Token"><div className="field-with-icon"><KeyRound size={14} /><input type="password" value={githubToken} onChange={(event) => setGithubToken(event.target.value)} placeholder="github_pat_…" /></div></Field>
        <button className="settings-primary" disabled={!githubToken} onClick={() => void saveGithub()}><Github size={14} /> Connect GitHub</button>
      </SettingsSection>}
      {section === "security" && <SettingsSection title="Privacy & Security" description="OpenForge keeps trust boundaries visible and explicit.">
        <div className="security-large"><ShieldCheck size={28} /><div><strong>Secrets never enter renderer storage</strong><p>API and GitHub tokens are retrieved by Rust from the operating-system credential vault. Workspace operations are canonicalized against the trusted root.</p></div></div>
        <Toggle title="Workspace trust" description="Allow terminals, tasks, MCP servers, and agent tools in this workspace." checked={trusted} onChange={(value) => { if (!workspaceRoot) return; void setWorkspaceTrust(workspaceRoot, value).then(() => { setTrusted(value); setStatus(value ? "Workspace trusted" : "Workspace restricted"); }); }} />
      </SettingsSection>}
      {status && <div className="settings-toast">{status}</div>}
    </main>
  </div>;
}

function SettingsSection({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return <section className="settings-section"><header><h1>{title}</h1><p>{description}</p></header><div className="settings-section-body">{children}</div></section>;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="settings-field"><span>{label}</span>{children}</label>; }

function Toggle({ title, description, defaultChecked, checked, onChange }: { title: string; description: string; defaultChecked?: boolean; checked?: boolean; onChange?: (checked: boolean) => void }) {
  return <label className="settings-toggle"><div><strong>{title}</strong><span>{description}</span></div><input type="checkbox" defaultChecked={defaultChecked} checked={checked} onChange={(event) => onChange?.(event.target.checked)} /></label>;
}

function splitArguments(value: string): string[] {
  return [...value.matchAll(/"([^"]*)"|\S+/g)].map((match) => match[1] ?? match[0]);
}

function environmentText(env: Record<string, string>): string { return Object.entries(env).map(([name, value]) => `${name}=${value}`).join("\n"); }
function parseEnvironment(value: string): Record<string, string> {
  return Object.fromEntries(value.split(/\r?\n/).map((line) => line.split(/=(.*)/s)).filter(([name]) => Boolean(name.trim())).map(([name, content = ""]) => [name.trim(), content]));
}

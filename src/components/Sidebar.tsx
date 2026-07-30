import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, CheckCircle2, ChevronDown, ChevronRight, CircleDot, Compass, Download, File, FileCode2, FileJson, FileText, Folder, FolderOpen, GitBranch, Github, GitPullRequest, LoaderCircle, PackageCheck, PlayCircle, RefreshCw, Search as SearchIcon, Trash2 } from "lucide-react";
import { checkoutBranch, chooseWorkspace, commitChanges, getGitBranches, getGithubItems, installExtension, listDirectory, listExtensions, openExternal, openWorkspace, pullBranch, pushBranch, searchExtensions, searchWorkspace, stageAll, uninstallExtension, type InstalledExtension, type RegistryExtension } from "../lib/bridge";
import { useAppStore } from "../store";
import type { FileNode, GitBranchInfo, GitFileStatus, SearchHit } from "../types";

function FileIcon({ name }: { name: string }) {
  const ext = name.split(".").pop()?.toLowerCase();
  if (["ts", "tsx", "js", "jsx", "rs", "py"].includes(ext ?? "")) return <FileCode2 size={14} />;
  if (ext === "json") return <FileJson size={14} />;
  if (["md", "txt"].includes(ext ?? "")) return <FileText size={14} />;
  return <File size={14} />;
}

function OpenFolderPrompt({ message = "Open a folder to use workspace tools." }: { message?: string }) {
  const setWorkspace = useAppStore((state) => state.setWorkspace);
  const openFolder = async () => {
    const root = await chooseWorkspace();
    if (root) setWorkspace(root, await openWorkspace(root));
  };
  return <div className="workspace-prompt"><FolderOpen size={25} /><p>{message}</p><button className="primary-button" onClick={() => void openFolder()}>Open Folder</button></div>;
}

function TreeNode({ node, depth = 0 }: { node: FileNode; depth?: number }) {
  const [open, setOpen] = useState(depth === 0);
  const [children, setChildren] = useState(node.children);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const root = useAppStore((s) => s.workspaceRoot);
  const openFile = useAppStore((s) => s.openFile);
  const gitStatus = useAppStore((s) => s.gitStatus[node.relativePath.replace(/\\/g, "/")]);
  useEffect(() => setChildren(node.children), [node]);
  const toggle = async () => {
    const expanding = !open;
    setOpen(expanding);
    if (!expanding || children !== undefined || loading || !root) return;
    setLoading(true);
    setError("");
    try { setChildren(await listDirectory(root, node.path)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setLoading(false); }
  };
  if (node.isDirectory) {
    return <div>
      <button className="tree-row" title={error || node.path} style={{ paddingLeft: 8 + depth * 14 }} onClick={() => void toggle()}>
        {loading ? <LoaderCircle className="spin" size={13} /> : open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        {open ? <FolderOpen size={14} /> : <Folder size={14} />}
        <span>{node.name}</span>
      </button>
      {open && children?.map((child) => <TreeNode key={child.path} node={child} depth={depth + 1} />)}
    </div>;
  }
  return <button className={`tree-row file-row git-${gitStatus ?? "clean"}`} style={{ paddingLeft: 22 + depth * 14 }} onClick={() => openFile(node.path, node.name)}>
    <FileIcon name={node.name} /><span>{node.name}</span>{gitStatus && <b className="tree-git-badge">{gitStatus}</b>}
  </button>;
}

function ExplorerView() {
  const tree = useAppStore((s) => s.workspaceTree);
  const refreshWorkspace = useAppStore((s) => s.refreshWorkspace);
  const refreshGitStatus = useAppStore((s) => s.refreshGitStatus);
  useEffect(() => { void refreshGitStatus(); const timer = setInterval(() => void refreshGitStatus(), 2000); return () => clearInterval(timer); }, [refreshGitStatus]);
  return <>
    <div className="sidebar-heading"><span>EXPLORER</span><div><button title="Refresh explorer" onClick={() => void refreshWorkspace()}><RefreshCw size={14} /></button></div></div>
    {tree ? <div className="tree"><TreeNode node={tree} /></div> : <OpenFolderPrompt message="Open a project folder to start building." />}
  </>;
}

function SearchView() {
  const root = useAppStore((s) => s.workspaceRoot);
  const openFile = useAppStore((s) => s.openFile);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  useEffect(() => {
    const timer = setTimeout(() => {
      if (query.trim() && root) searchWorkspace(root, query).then(setHits).catch(() => setHits([]));
      else setHits([]);
    }, 220);
    return () => clearTimeout(timer);
  }, [query, root]);
  return <>
    <div className="sidebar-heading"><span>SEARCH</span></div>
    <div className="search-box"><SearchIcon size={14} /><input disabled={!root} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={root ? "Search workspace" : "Open a folder to search"} /></div>
    {!root && <OpenFolderPrompt />}
    {root && <div className="search-results">{hits.map((hit, i) => <button key={`${hit.path}-${hit.line}-${i}`} className="search-hit" onClick={() => openFile(hit.path, hit.relativePath.split("/").pop() || hit.relativePath)}>
      <strong>{hit.relativePath}</strong><span>{hit.line}:{hit.column} · {hit.preview}</span>
    </button>)}</div>}
  </>;
}

function GitView() {
  const root = useAppStore((s) => s.workspaceRoot);
  const openFile = useAppStore((s) => s.openFile);
  const gitStatus = useAppStore((s) => s.gitStatus);
  const refreshGitStatus = useAppStore((s) => s.refreshGitStatus);
  const files: GitFileStatus[] = Object.entries(gitStatus).map(([path, status]) => ({ path, status }));
  const [branches, setBranches] = useState<GitBranchInfo[]>([]);
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState("");
  const refresh = async () => {
    if (!root) return;
    const [, nextBranches] = await Promise.all([refreshGitStatus(), getGitBranches(root)]);
    setBranches(nextBranches);
  };
  useEffect(() => { void refresh().catch(() => setBranches([])); const timer = setInterval(() => void refreshGitStatus(), 2000); return () => clearInterval(timer); }, [root, refreshGitStatus]);
  const run = async (label: string, action: () => Promise<unknown>) => {
    setStatus(`${label}…`);
    try { await action(); setStatus(`${label} complete`); await refresh(); }
    catch (error) { setStatus(String(error)); }
  };
  const commit = () => run("Commit", async () => { await stageAll(root); await commitChanges(root, message); setMessage(""); });
  if (!root) return <><div className="sidebar-heading"><span>SOURCE CONTROL</span></div><OpenFolderPrompt message="Open a Git repository to view changes, branches, and commits." /></>;
  return <>
    <div className="sidebar-heading"><span>SOURCE CONTROL</span><button onClick={() => void refresh()}><RefreshCw size={14} /></button></div>
    <div className="git-toolbar">
      <select value={branches.find((branch) => branch.current)?.name ?? ""} onChange={(event) => void run("Checkout", () => checkoutBranch(root, event.target.value))}>{branches.map((branch) => <option key={branch.name}>{branch.name}</option>)}</select>
      <button title="Pull" onClick={() => void run("Pull", () => pullBranch(root))}><ArrowDown size={14} /></button>
      <button title="Push" onClick={() => void run("Push", () => pushBranch(root))}><ArrowUp size={14} /></button>
    </div>
    <textarea className="commit-box" value={message} onChange={(event) => setMessage(event.target.value)} onKeyDown={(event) => { if (event.ctrlKey && event.key === "Enter") void commit(); }} placeholder="Message (Ctrl+Enter to commit)" />
    <button className="primary-button full" disabled={!message.trim()} onClick={() => void commit()}>Commit staged + unstaged</button>
    {status && <div className="git-status-message">{status}</div>}
    <div className="section-label">CHANGES <span>{files.length}</span></div>
    {files.map((file) => <button className={`git-file git-${file.status}`} key={file.path} onClick={() => openFile(`${root}/${file.path}`, file.path.split("/").pop() || file.path)}><span>{file.path}</span><b>{file.status}</b></button>)}
  </>;
}

function ExtensionsView() {
  const [view, setView] = useState<"discover" | "installed">("discover");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<RegistryExtension[]>([]);
  const [installed, setInstalled] = useState<InstalledExtension[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);
  const refreshInstalled = async () => setInstalled(await listExtensions());
  useEffect(() => { void refreshInstalled().catch((reason) => setError(String(reason))); }, []);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      if (view !== "discover") return;
      setLoading(true); setError("");
      searchExtensions(query).then((value) => { if (active) setResults(value.extensions ?? []); }).catch((reason) => { if (active) { setResults([]); setError(String(reason)); } }).finally(() => { if (active) setLoading(false); });
    }, query.trim() ? 300 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [query, refreshKey, view]);
  const install = async (extension: RegistryExtension) => {
    const id = `${extension.namespace}.${extension.name}`;
    setBusy(id); setError(""); setStatus("");
    try { await installExtension(id); await refreshInstalled(); setStatus(`${extension.displayName ?? extension.name} is installed for this user.`); }
    catch (reason) { setError(String(reason)); }
    finally { setBusy(""); }
  };
  const uninstall = async (id: string) => {
    if (!window.confirm(`Uninstall ${id}?`)) return;
    setBusy(id); setError(""); setStatus("");
    try { await uninstallExtension(id); await refreshInstalled(); setStatus(`${id} was uninstalled.`); }
    catch (reason) { setError(String(reason)); }
    finally { setBusy(""); }
  };
  return <><div className="sidebar-heading"><span>EXTENSIONS</span><button title="Refresh extensions" onClick={() => { void refreshInstalled(); setRefreshKey((value) => value + 1); }}><RefreshCw size={14} /></button></div>
    <div className="extension-scope"><span>USER</span><small>Available in every project</small></div>
    <div className="search-box"><SearchIcon size={14} /><input value={query} onChange={(event) => { setQuery(event.target.value); setView("discover"); }} placeholder="Search Open VSX Marketplace" /></div>
    <div className="extension-tabs"><button className={view === "discover" ? "active" : ""} onClick={() => setView("discover")}><Compass size={13} /> Discover</button><button className={view === "installed" ? "active" : ""} onClick={() => setView("installed")}><PackageCheck size={13} /> Installed <span>{installed.length}</span></button></div>
    {error && <div className="extension-error">{error}</div>}
    {status && <div className="extension-status"><CheckCircle2 size={13} />{status}</div>}
    {view === "installed" && <div className="extension-results"><div className="section-label">INSTALLED FOR THIS USER <span>{installed.length}</span></div>{installed.length === 0 && <div className="workspace-prompt"><PackageCheck size={25} /><p>Your extensions will be available in every project.</p><button className="secondary-button" onClick={() => setView("discover")}>Browse Marketplace</button></div>}{installed.map((extension) => <div className="extension-card" key={extension.id}><div className="extension-logo"><PackageCheck size={17} /></div><div><strong>{extension.name}</strong><p>{extension.description || extension.id}</p><span className="extension-meta">{extension.id} · {extension.version}</span><button className="secondary-button danger-text" disabled={busy === extension.id} onClick={() => void uninstall(extension.id)}>{busy === extension.id ? <LoaderCircle className="spin" size={12} /> : <Trash2 size={12} />} Uninstall</button></div></div>)}</div>}
    {view === "discover" && <div className="extension-results"><div className="section-label">{query.trim() ? "SEARCH RESULTS" : "POPULAR ON OPEN VSX"}<span>{results.length}</span></div>{loading && <div className="extension-loading"><LoaderCircle className="spin" size={16} /> Loading Marketplace…</div>}{!loading && results.length === 0 && !error && <div className="empty-state">No extensions matched your search.</div>}{!loading && results.map((extension) => { const id = `${extension.namespace}.${extension.name}`; const current = installed.find((item) => item.id === id); const update = Boolean(current && current.version !== extension.version); return <div className="extension-card" key={id}><div className="extension-logo">{(extension.displayName ?? extension.name).slice(0, 1).toUpperCase()}</div><div><strong>{extension.displayName ?? extension.name}</strong><p>{extension.description || id}</p><span className="extension-meta">{extension.namespace} · {extension.version}{extension.downloadCount ? ` · ${extension.downloadCount.toLocaleString()} installs` : ""}</span><button className="secondary-button" disabled={Boolean(current && !update) || busy === id} onClick={() => void install(extension)}>{busy === id ? <LoaderCircle className="spin" size={12} /> : current && !update ? <PackageCheck size={12} /> : <Download size={12} />} {update ? "Update" : current ? "Installed" : "Install"}</button></div></div>; })}</div>}
  </>;
}

type GithubItem = { id: number; number?: number; title?: string; html_url?: string; state?: string; conclusion?: string | null; status?: string; name?: string; pull_request?: unknown };

function GithubView() {
  const root = useAppStore((state) => state.workspaceRoot);
  const setSettingsOpen = useAppStore((state) => state.setSettingsOpen);
  const [tab, setTab] = useState<"pulls" | "issues" | "actions">("pulls");
  const [items, setItems] = useState<GithubItem[]>([]);
  const [error, setError] = useState("");
  const load = async () => {
    if (!root) return;
    setError("");
    try {
      const value = await getGithubItems(root, tab) as GithubItem[] | { workflow_runs?: GithubItem[] };
      setItems(Array.isArray(value) ? value.filter((item) => tab !== "issues" || !item.pull_request) : value.workflow_runs ?? []);
    } catch (reason) { setItems([]); setError(String(reason)); }
  };
  useEffect(() => { void load(); }, [root, tab]);
  const Icon = tab === "pulls" ? GitPullRequest : tab === "issues" ? CircleDot : PlayCircle;
  if (!root) return <><div className="sidebar-heading"><span>GITHUB</span></div><OpenFolderPrompt message="Open a GitHub repository to view pull requests, issues, and Actions." /></>;
  return <>
    <div className="sidebar-heading"><span>GITHUB</span><button onClick={() => void load()}><RefreshCw size={14} /></button></div>
    <div className="github-tabs">{(["pulls", "issues", "actions"] as const).map((item) => <button key={item} className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{item}</button>)}</div>
    {error && <div className="github-empty"><Github size={24} /><p>{error}</p><button onClick={() => setSettingsOpen(true)}>Open GitHub settings</button></div>}
    {!error && items.length === 0 && <div className="github-empty"><CheckCircle2 size={24} /><p>No open {tab}.</p></div>}
    <div className="github-items">{items.map((item) => <button key={item.id} disabled={!item.html_url} onClick={() => item.html_url && void openExternal(item.html_url)}><Icon size={14} /><div><strong>{item.title ?? item.name ?? `Run #${item.id}`}</strong><span>#{item.number ?? item.id} · {item.conclusion ?? item.status ?? item.state}</span></div></button>)}</div>
  </>;
}

export function Sidebar() {
  const activity = useAppStore((s) => s.activity);
  return <aside className="sidebar">{activity === "explorer" && <ExplorerView />}{activity === "search" && <SearchView />}{activity === "git" && <GitView />}{activity === "github" && <GithubView />}{activity === "extensions" && <ExtensionsView />}</aside>;
}

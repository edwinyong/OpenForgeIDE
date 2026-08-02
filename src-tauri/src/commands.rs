use std::{fs, path::{Path, PathBuf}, process::Command};
use git2::{Repository, Status};
use ignore::WalkBuilder;
use keyring::{Entry, Error as KeyringError};
use regex::RegexBuilder;
use reqwest::Client;
use serde_json::{json, Value};
#[cfg(feature = "tauri-app")]
use tauri::{AppHandle, Emitter, State};
use crate::{models::{AgentRequest, ChatRequest, EmbeddingRequest, FileNode, FileSearchHit, GitBranchInfo, GitFileStatus, SearchHit}, security};
#[cfg(feature = "tauri-app")]
use crate::terminal::TerminalManager;

const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_DIRECTORY_ENTRIES: usize = 2_000;

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub async fn open_workspace(root: String) -> Result<FileNode, String> {
    tokio::task::spawn_blocking(move || open_workspace_sync(&root))
        .await
        .map_err(|error| format!("Workspace scan failed: {error}"))?
}

fn open_workspace_sync(root: &str) -> Result<FileNode, String> {
    let canonical = security::canonical_root(root)?;
    let mut workspace = file_node(&canonical, &canonical)?;
    workspace.children = Some(directory_children(&canonical, &canonical)?);
    Ok(workspace)
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub async fn list_directory(root: String, path: String) -> Result<Vec<FileNode>, String> {
    tokio::task::spawn_blocking(move || {
        let root = security::canonical_root(&root)?;
        let path = security::existing_path_in_root(&root.to_string_lossy(), &path)?;
        if !fs::symlink_metadata(&path).map_err(|error| error.to_string())?.file_type().is_dir() {
            return Err("Path is not a directory".to_string());
        }
        directory_children(&root, &path)
    })
    .await
    .map_err(|error| format!("Directory scan failed: {error}"))?
}

fn file_node(root: &Path, path: &Path) -> Result<FileNode, String> {
    let is_directory = fs::symlink_metadata(path).map_err(|error| error.to_string())?.file_type().is_dir();
    let name = path.file_name().map(|v| v.to_string_lossy().to_string()).unwrap_or_else(|| path.to_string_lossy().to_string());
    let relative_path = path.strip_prefix(root).unwrap_or(path).to_string_lossy().replace('\\', "/");
    Ok(FileNode { name, path: path.to_string_lossy().to_string(), relative_path, is_directory, children: None })
}

fn directory_children(root: &Path, path: &Path) -> Result<Vec<FileNode>, String> {
    let mut children = fs::read_dir(path)
        .map_err(|error| error.to_string())?
        .filter_map(Result::ok)
        .filter(|entry| {
            let is_directory = entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false);
            !is_directory || !ignored_directory_name(&entry.file_name().to_string_lossy())
        })
        .take(MAX_DIRECTORY_ENTRIES)
        .filter_map(|entry| file_node(root, &entry.path()).ok())
        .collect::<Vec<_>>();
    children.sort_by_key(|node| (!node.is_directory, node.name.to_lowercase()));
    Ok(children)
}

fn ignored_directory_name(name: &str) -> bool {
    matches!(name, ".git" | ".openforge" | ".next" | ".cache" | ".venv" | "node_modules" | "target" | "dist" | "build" | "out" | "venv")
}

#[cfg(test)]
mod workspace_tests {
    use super::*;

    #[tokio::test]
    async fn workspace_tree_is_shallow_and_generated_directories_are_hidden() {
        let root = std::env::temp_dir().join(format!("openforge-workspace-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(root.join("src").join("nested")).unwrap();
        fs::create_dir_all(root.join("node_modules").join("package")).unwrap();
        fs::write(root.join("src").join("main.ts"), "export {};\n").unwrap();

        let tree = open_workspace(root.to_string_lossy().to_string()).await.unwrap();
        let root_children = tree.children.unwrap();
        let src = root_children.iter().find(|node| node.name == "src").unwrap();
        assert!(src.is_directory);
        assert!(src.children.is_none(), "nested directories must not be scanned eagerly");
        assert!(!root_children.iter().any(|node| node.name == "node_modules"));

        let src_children = list_directory(root.to_string_lossy().to_string(), src.path.clone()).await.unwrap();
        assert!(src_children.iter().any(|node| node.name == "main.ts"));
        assert!(src_children.iter().any(|node| node.name == "nested" && node.children.is_none()));

        fs::remove_dir_all(root).unwrap();
    }
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn read_text_file(root: String, path: String) -> Result<String, String> {
    let path = security::existing_path_in_root(&root, &path)?;
    let metadata = fs::metadata(&path).map_err(|e| e.to_string())?;
    if metadata.len() > MAX_FILE_BYTES { return Err("File is too large for the editor".to_string()); }
    fs::read_to_string(path).map_err(|e| format!("Only UTF-8 text files are currently supported: {e}"))
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn write_text_file(root: String, path: String, contents: String) -> Result<(), String> {
    let path = security::writable_path_in_root(&root, &path)?;
    let temporary = temporary_path(&path);
    fs::write(&temporary, contents.as_bytes()).map_err(|e| e.to_string())?;
    if path.exists() { fs::remove_file(&path).map_err(|e| e.to_string())?; }
    fs::rename(temporary, path).map_err(|e| e.to_string())
}

fn temporary_path(path: &Path) -> PathBuf {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    path.with_file_name(format!(".{name}.openforge.tmp"))
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn search_workspace(root: String, query: String, max_results: Option<usize>) -> Result<Vec<SearchHit>, String> {
    let root_path = security::canonical_root(&root)?;
    let regex = RegexBuilder::new(&regex::escape(&query)).case_insensitive(true).build().map_err(|e| e.to_string())?;
    let mut hits = Vec::new();
    let limit = max_results.unwrap_or(250).min(2000);
    for entry in WalkBuilder::new(&root_path).hidden(false).git_ignore(true).git_global(true).git_exclude(true).build().filter_map(Result::ok) {
        if hits.len() >= limit { break; }
        if !entry.file_type().map(|t| t.is_file()).unwrap_or(false) { continue; }
        let metadata = match entry.metadata() { Ok(m) => m, Err(_) => continue };
        if metadata.len() > MAX_FILE_BYTES { continue; }
        let text = match fs::read_to_string(entry.path()) { Ok(v) => v, Err(_) => continue };
        for (line_index, line) in text.lines().enumerate() {
            if let Some(found) = regex.find(line) {
                hits.push(SearchHit {
                    path: entry.path().to_string_lossy().to_string(),
                    relative_path: entry.path().strip_prefix(&root_path).unwrap_or(entry.path()).to_string_lossy().replace('\\', "/"),
                    line: line_index + 1,
                    column: found.start() + 1,
                    preview: line.trim().chars().take(240).collect(),
                });
                if hits.len() >= limit { break; }
            }
        }
    }
    Ok(hits)
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn find_files(root: String, query: String, max_results: Option<usize>) -> Result<Vec<FileSearchHit>, String> {
    let root_path = security::canonical_root(&root)?;
    let needle = query.trim().to_lowercase();
    if needle.is_empty() { return Ok(Vec::new()); }
    let mut hits = Vec::new();
    for entry in WalkBuilder::new(&root_path).hidden(false).git_ignore(true).git_global(true).git_exclude(true).build().filter_map(Result::ok) {
        if !entry.file_type().map(|kind| kind.is_file()).unwrap_or(false) { continue; }
        let relative = entry.path().strip_prefix(&root_path).unwrap_or(entry.path()).to_string_lossy().replace('\\', "/");
        if let Some(score) = fuzzy_path_score(&relative.to_lowercase(), &needle) {
            hits.push(FileSearchHit { path: entry.path().to_string_lossy().to_string(), relative_path: relative, score });
        }
    }
    hits.sort_by(|a, b| b.score.cmp(&a.score).then_with(|| a.relative_path.len().cmp(&b.relative_path.len())).then_with(|| a.relative_path.cmp(&b.relative_path)));
    hits.truncate(max_results.unwrap_or(100).min(500));
    Ok(hits)
}

fn fuzzy_path_score(path: &str, query: &str) -> Option<i64> {
    if let Some(index) = path.rfind(query) { return Some(10_000 - index as i64 - path.len() as i64); }
    let mut score = 0i64;
    let mut offset = 0usize;
    let mut previous = None;
    for needle in query.chars() {
        let found = path[offset..].find(needle)? + offset;
        score += if previous == Some(found.saturating_sub(1)) { 30 } else { 10 };
        if found == 0 || path.as_bytes().get(found.wrapping_sub(1)).is_some_and(|value| matches!(*value, b'/' | b'\\' | b'_' | b'-' | b'.')) { score += 20; }
        previous = Some(found);
        offset = found + needle.len_utf8();
    }
    Some(score - path.len() as i64)
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn git_status(root: String) -> Result<Vec<GitFileStatus>, String> {
    let root = security::canonical_root(&root)?;
    let repo = Repository::discover(root).map_err(|e| e.to_string())?;
    let statuses = repo.statuses(None).map_err(|e| e.to_string())?;
    Ok(statuses.iter().filter_map(|entry| entry.path().map(|path| GitFileStatus { path: path.to_string(), status: status_label(entry.status()) })).collect())
}

fn status_label(status: Status) -> String {
    if status.is_conflicted() { "!" } else if status.is_wt_new() || status.is_index_new() { "A" } else if status.is_wt_deleted() || status.is_index_deleted() { "D" } else if status.is_wt_renamed() || status.is_index_renamed() { "R" } else { "M" }.to_string()
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn git_diff(root: String) -> Result<String, String> {
    run_git(&root, &["diff", "--no-ext-diff", "--minimal"])
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn git_stage_all(root: String) -> Result<String, String> { run_git(&root, &["add", "--all"]) }

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn git_commit(root: String, message: String) -> Result<String, String> {
    let message = message.trim();
    if message.is_empty() { return Err("Commit message is required".into()); }
    run_git(&root, &["commit", "-m", message])
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn git_branches(root: String) -> Result<Vec<GitBranchInfo>, String> {
    let output = run_git(&root, &["branch", "--format=%(HEAD)|%(refname:short)"])?;
    Ok(output.lines().filter_map(|line| {
        let (head, name) = line.split_once('|')?;
        Some(GitBranchInfo { name: name.to_string(), current: head == "*" })
    }).collect())
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn git_checkout(root: String, branch: String) -> Result<String, String> { run_git(&root, &["checkout", &branch]) }

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn git_pull(root: String) -> Result<String, String> { run_git(&root, &["pull", "--ff-only"]) }

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn git_push(root: String) -> Result<String, String> { run_git(&root, &["push"]) }

fn run_git(root: &str, args: &[&str]) -> Result<String, String> {
    let root = security::canonical_root(root)?;
    let output = Command::new("git").args(args).current_dir(root).output().map_err(|e| e.to_string())?;
    if !output.status.success() { return Err(String::from_utf8_lossy(&output.stderr).to_string()); }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn save_provider_secret(provider_id: String, secret: String) -> Result<(), String> {
    if secret.trim().is_empty() { return Err("API key cannot be empty".into()); }
    model_secret_entry(&provider_id)?.set_password(&secret).map_err(|e| e.to_string())
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn has_provider_secret(provider_id: String) -> Result<bool, String> {
    match model_secret_entry(&provider_id)?.get_password() {
        Ok(_) => Ok(true),
        Err(KeyringError::NoEntry) => Ok(false),
        Err(error) => Err(error.to_string()),
    }
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn delete_provider_secret(provider_id: String) -> Result<(), String> {
    let entry = model_secret_entry(&provider_id)?;
    match entry.delete_credential() {
        Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn save_github_secret(secret: String) -> Result<(), String> {
    if secret.trim().is_empty() { return Err("GitHub token cannot be empty".into()); }
    credential_entry("github")?.set_password(&secret).map_err(|e| e.to_string())
}

fn model_secret_entry(provider_id: &str) -> Result<Entry, String> {
    credential_entry(&format!("model:{provider_id}"))
}

fn credential_entry(account: &str) -> Result<Entry, String> {
    let valid = !account.is_empty() && account.len() <= 134 && account.chars().all(|character| character.is_ascii_alphanumeric() || matches!(character, '.' | '-' | '_' | ':'));
    if !valid { return Err("Provider ID may only contain letters, numbers, dots, dashes, underscores, and colons".into()); }
    Entry::new("openforge-ide", account).map_err(|e| e.to_string())
}

fn provider_secret(provider_id: &str) -> Option<String> {
    model_secret_entry(provider_id).ok()?.get_password().ok().or_else(|| (provider_id != "github").then(|| credential_entry(provider_id).ok()?.get_password().ok()).flatten())
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub async fn github_items(root: String, kind: String) -> Result<Value, String> {
    let remote = run_git(&root, &["remote", "get-url", "origin"])?;
    let repository = github_repository(remote.trim()).ok_or_else(|| "Origin is not a GitHub repository".to_string())?;
    let path = match kind.as_str() {
        "pulls" => format!("repos/{repository}/pulls?state=open&per_page=30"),
        "issues" => format!("repos/{repository}/issues?state=open&per_page=30"),
        "actions" => format!("repos/{repository}/actions/runs?per_page=30"),
        _ => return Err("Unsupported GitHub resource".into())
    };
    let token = credential_entry("github").ok().and_then(|entry| entry.get_password().ok()).ok_or_else(|| "Connect GitHub in Settings first".to_string())?;
    Client::new().get(format!("https://api.github.com/{path}"))
        .header("User-Agent", "OpenForge-IDE")
        .header("Accept", "application/vnd.github+json")
        .bearer_auth(token)
        .send().await.map_err(|e| e.to_string())?
        .error_for_status().map_err(|e| e.to_string())?
        .json().await.map_err(|e| e.to_string())
}

fn github_repository(remote: &str) -> Option<String> {
    let path = if let Some(value) = remote.strip_prefix("git@github.com:") {
        value
    } else {
        remote.strip_prefix("https://github.com/")?.split(['?', '#']).next()?
    };
    let repository = path.trim_end_matches('/').trim_end_matches(".git");
    (repository.split('/').count() == 2).then(|| repository.to_string())
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub async fn list_models(provider_id: String, base_url: String) -> Result<Vec<String>, String> {
    let url = format!("{}/models", base_url.trim_end_matches('/'));
    let mut request = Client::new().get(url);
    if let Some(secret) = provider_secret(&provider_id) { request = request.bearer_auth(secret); }
    let value: Value = request.send().await.map_err(|e| e.to_string())?.error_for_status().map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
    Ok(value.get("data").and_then(Value::as_array).into_iter().flatten().filter_map(|item| item.get("id").and_then(Value::as_str).map(str::to_owned)).collect())
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub async fn chat_completion(request: ChatRequest) -> Result<String, String> {
    if request.local_only && !security::is_local_endpoint(&request.base_url) {
        return Err("Local-only mode blocked a non-local model endpoint".into());
    }
    let url = format!("{}/chat/completions", request.base_url.trim_end_matches('/'));
    let mut http = Client::new().post(url).json(&json!({
        "model": request.model,
        "messages": request.messages,
        "temperature": request.temperature.clamp(0.0, 2.0),
        "max_tokens": request.max_tokens.clamp(1, 131_072),
        "stream": false
    }));
    if let Some(secret) = provider_secret(&request.provider_id) { http = http.bearer_auth(secret); }
    let value: Value = http.send().await.map_err(|e| e.to_string())?.error_for_status().map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
    value.pointer("/choices/0/message/content").and_then(Value::as_str).map(str::to_owned).ok_or_else(|| "Provider returned no assistant message".to_string())
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub async fn create_embeddings(request: EmbeddingRequest) -> Result<Vec<Vec<f32>>, String> {
    if request.local_only && !security::is_local_endpoint(&request.base_url) {
        return Err("Local-only mode blocked a non-local embedding endpoint".into());
    }
    if request.input.is_empty() || request.input.len() > 64 { return Err("Embedding batch must contain 1 to 64 inputs".into()); }
    let url = format!("{}/embeddings", request.base_url.trim_end_matches('/'));
    let mut http = Client::new().post(url).json(&json!({ "model": request.model, "input": request.input }));
    if let Some(secret) = provider_secret(&request.provider_id) { http = http.bearer_auth(secret); }
    let value: Value = http.send().await.map_err(|e| e.to_string())?.error_for_status().map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
    let mut data = value.get("data").and_then(Value::as_array).ok_or_else(|| "Provider returned no embeddings".to_string())?.iter().map(|item| {
        let index = item.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;
        let vector = item.get("embedding").and_then(Value::as_array).ok_or_else(|| "Provider returned an invalid embedding".to_string())?.iter().map(|number| number.as_f64().map(|value| value as f32).ok_or_else(|| "Embedding contains a non-number".to_string())).collect::<Result<Vec<_>, _>>()?;
        Ok((index, vector))
    }).collect::<Result<Vec<_>, String>>()?;
    data.sort_by_key(|item| item.0);
    if data.len() != request.input.len() { return Err("Provider returned the wrong number of embeddings".into()); }
    Ok(data.into_iter().map(|item| item.1).collect())
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub async fn agent_completion(request: AgentRequest) -> Result<Value, String> {
    if request.local_only && !security::is_local_endpoint(&request.base_url) {
        return Err("Local-only mode blocked a non-local model endpoint".into());
    }
    if request.messages.is_empty() { return Err("Agent messages cannot be empty".into()); }
    let url = format!("{}/chat/completions", request.base_url.trim_end_matches('/'));
    let mut http = Client::new().post(url).json(&json!({
        "model": request.model,
        "messages": request.messages,
        "tools": request.tools,
        "tool_choice": "auto",
        "temperature": request.temperature.clamp(0.0, 2.0),
        "max_tokens": request.max_tokens.clamp(1, 131_072),
        "stream": false
    }));
    if let Some(secret) = provider_secret(&request.provider_id) { http = http.bearer_auth(secret); }
    let value: Value = http.send().await.map_err(|e| e.to_string())?.error_for_status().map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
    value.pointer("/choices/0/message").cloned().ok_or_else(|| "Provider returned no agent message".into())
}

#[cfg(feature = "tauri-app")]
#[tauri::command]
pub fn create_terminal(app: AppHandle, state: State<'_, TerminalManager>, cwd: String) -> Result<String, String> {
    state.create(cwd, move |event| { let _ = app.emit("terminal-output", event); })
}
#[cfg(feature = "tauri-app")]
#[tauri::command]
pub fn terminal_write(state: State<'_, TerminalManager>, session_id: String, data: String) -> Result<(), String> { state.write(&session_id, &data) }
#[cfg(feature = "tauri-app")]
#[tauri::command]
pub fn terminal_resize(state: State<'_, TerminalManager>, session_id: String, cols: u16, rows: u16) -> Result<(), String> { state.resize(&session_id, cols, rows) }
#[cfg(feature = "tauri-app")]
#[tauri::command]
pub fn close_terminal(state: State<'_, TerminalManager>, session_id: String) { state.close(&session_id); }

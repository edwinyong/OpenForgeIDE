use std::{collections::HashSet, fs, path::{Path, PathBuf}};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;
use crate::security;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileChange { pub path: String, pub expected_hash: Option<String>, pub content: String }

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum WorkspaceChange {
    Write { path: String, #[serde(rename = "expectedHash")] expected_hash: Option<String>, content: String },
    Delete { path: String, #[serde(rename = "expectedHash")] expected_hash: Option<String> },
    Mkdir { path: String },
}

impl WorkspaceChange {
    fn path(&self) -> &str { match self { Self::Write { path, .. } | Self::Delete { path, .. } | Self::Mkdir { path } => path } }
    fn kind(&self) -> &'static str { match self { Self::Write { .. } => "write", Self::Delete { .. } => "delete", Self::Mkdir { .. } => "mkdir" } }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppliedChange {
    pub path: String,
    pub kind: String,
    pub previous_hash: Option<String>,
    pub new_hash: Option<String>,
    pub previous_kind: String,
    pub new_kind: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppliedChangeSet { pub checkpoint_id: String, pub changes: Vec<AppliedChange> }

pub fn content_hash(content: &str) -> String { bytes_hash(content.as_bytes()) }
fn bytes_hash(content: &[u8]) -> String { format!("sha256:{:x}", Sha256::digest(content)) }

fn checkpoint_dir(root: &Path, id: &str) -> Result<PathBuf, String> {
    let path = root.join(".openforge/checkpoints").join(id);
    fs::create_dir_all(path.join("files")).map_err(|e| e.to_string())?;
    Ok(path)
}

fn relative_path(root: &Path, path: &Path) -> Result<PathBuf, String> {
    path.strip_prefix(root).map(Path::to_path_buf).map_err(|_| "Path escapes the trusted workspace".into())
}

fn file_state(path: &Path) -> Result<(String, Option<String>), String> {
    if !path.exists() { return Ok(("missing".into(), None)); }
    if path.is_dir() { return Ok(("directory".into(), None)); }
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    Ok(("file".into(), Some(bytes_hash(&bytes))))
}

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() { fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let temporary = path.with_file_name(format!(".{name}.openforge.tmp"));
    fs::write(&temporary, bytes).map_err(|e| e.to_string())?;
    if path.exists() { fs::remove_file(path).map_err(|e| e.to_string())?; }
    fs::rename(temporary, path).map_err(|e| e.to_string())
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn apply_workspace_changes(root: String, changes: Vec<WorkspaceChange>) -> Result<AppliedChangeSet, String> {
    if changes.is_empty() { return Err("No workspace changes were provided".into()); }
    if changes.len() > 200 { return Err("A change set may affect at most 200 paths".into()); }
    let canonical = security::canonical_root(&root)?;
    let mut seen = HashSet::new();
    let mut prepared = Vec::with_capacity(changes.len());
    for change in changes {
        let path = security::workspace_path(&root, change.path())?;
        let relative = relative_path(&canonical, &path)?;
        let normalized = relative.to_string_lossy().replace('\\', "/");
        if normalized.starts_with(".git/") || normalized == ".git" || normalized.starts_with(".openforge/") || normalized == ".openforge" { return Err("AI changes cannot modify repository or OpenForge metadata".into()); }
        if !seen.insert(normalized.clone()) { return Err(format!("Duplicate change path: {normalized}")); }
        let (kind, hash) = file_state(&path)?;
        let expected = match &change { WorkspaceChange::Write { expected_hash, .. } | WorkspaceChange::Delete { expected_hash, .. } => expected_hash, WorkspaceChange::Mkdir { .. } => &None };
        if let Some(expected) = expected { if hash.as_ref() != Some(expected) { return Err(format!("{normalized} changed since the model read it")); } }
        else if kind == "file" && !matches!(&change, WorkspaceChange::Mkdir { .. }) { return Err(format!("{normalized} requires an expected hash")); }
        match &change {
            WorkspaceChange::Write { .. } if kind == "directory" => return Err(format!("{normalized} is a directory")),
            WorkspaceChange::Delete { .. } if kind == "missing" => return Err(format!("{normalized} does not exist")),
            WorkspaceChange::Delete { .. } if kind == "directory" && fs::read_dir(&path).map_err(|e| e.to_string())?.next().is_some() => return Err(format!("{normalized} is not an empty directory")),
            WorkspaceChange::Mkdir { .. } if kind == "file" => return Err(format!("{normalized} is a file")),
            _ => {}
        }
        prepared.push((change, path, relative, kind, hash));
    }

    let checkpoint_id = format!("{}-{}", Utc::now().timestamp_millis(), Uuid::new_v4());
    let checkpoint = checkpoint_dir(&canonical, &checkpoint_id)?;
    let mut applied = Vec::with_capacity(prepared.len());
    for (change, path, relative, previous_kind, previous_hash) in prepared {
        if previous_kind == "file" {
            let backup = checkpoint.join("files").join(&relative);
            if let Some(parent) = backup.parent() { fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
            fs::copy(&path, backup).map_err(|e| e.to_string())?;
        }
        match &change {
            WorkspaceChange::Write { content, .. } => atomic_write(&path, content.as_bytes())?,
            WorkspaceChange::Delete { .. } if previous_kind == "directory" => fs::remove_dir(&path).map_err(|e| e.to_string())?,
            WorkspaceChange::Delete { .. } => fs::remove_file(&path).map_err(|e| e.to_string())?,
            WorkspaceChange::Mkdir { .. } => fs::create_dir_all(&path).map_err(|e| e.to_string())?,
        }
        let (new_kind, new_hash) = file_state(&path)?;
        applied.push(AppliedChange { path: relative.to_string_lossy().replace('\\', "/"), kind: change.kind().into(), previous_hash, new_hash, previous_kind, new_kind });
    }
    fs::write(checkpoint.join("manifest.json"), serde_json::to_vec_pretty(&applied).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    Ok(AppliedChangeSet { checkpoint_id, changes: applied })
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn restore_checkpoint(root: String, checkpoint_id: String) -> Result<Vec<String>, String> {
    if checkpoint_id.is_empty() || !checkpoint_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') { return Err("Invalid checkpoint ID".into()); }
    let canonical = security::canonical_root(&root)?;
    let checkpoint = canonical.join(".openforge/checkpoints").join(&checkpoint_id);
    let manifest: Vec<AppliedChange> = serde_json::from_slice(&fs::read(checkpoint.join("manifest.json")).map_err(|_| "Checkpoint not found".to_string())?).map_err(|e| e.to_string())?;
    for change in &manifest {
        let path = security::workspace_path(&root, &change.path)?;
        let (kind, hash) = file_state(&path)?;
        if kind != change.new_kind || hash != change.new_hash { return Err(format!("Cannot revert {} because it changed after the AI edit", change.path)); }
    }
    let mut restored = Vec::with_capacity(manifest.len());
    for change in manifest.iter().rev() {
        let path = security::workspace_path(&root, &change.path)?;
        match change.previous_kind.as_str() {
            "file" => atomic_write(&path, &fs::read(checkpoint.join("files").join(PathBuf::from(&change.path))).map_err(|e| e.to_string())?)?,
            "directory" => { if path.exists() && path.is_file() { fs::remove_file(&path).map_err(|e| e.to_string())?; } fs::create_dir_all(&path).map_err(|e| e.to_string())?; },
            "missing" if path.is_file() => fs::remove_file(&path).map_err(|e| e.to_string())?,
            "missing" if path.is_dir() => fs::remove_dir(&path).map_err(|e| e.to_string())?,
            "missing" => {},
            _ => return Err("Checkpoint contains an invalid file state".into()),
        }
        restored.push(change.path.clone());
    }
    Ok(restored)
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn apply_changes(root: String, changes: Vec<FileChange>) -> Result<Vec<AppliedChange>, String> {
    let changes = changes.into_iter().map(|change| WorkspaceChange::Write { path: change.path, expected_hash: change.expected_hash, content: change.content }).collect();
    Ok(apply_workspace_changes(root, changes)?.changes)
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn list_checkpoints(root: String) -> Result<Vec<String>, String> {
    let root = security::canonical_root(&root)?.join(".openforge/checkpoints");
    if !root.exists() { return Ok(vec![]); }
    let mut values = fs::read_dir(root).map_err(|e| e.to_string())?.filter_map(Result::ok).filter(|entry| entry.path().is_dir()).map(|entry| entry.file_name().to_string_lossy().to_string()).collect::<Vec<_>>();
    values.sort_by(|a, b| b.cmp(a));
    Ok(values)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn create_update_delete_and_restore_are_conflict_safe() {
        let root = std::env::temp_dir().join(format!("openforge-patches-{}", Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("existing.txt"), "before").unwrap();
        let root_text = root.to_string_lossy().to_string();
        let result = apply_workspace_changes(root_text.clone(), vec![
            WorkspaceChange::Mkdir { path: "docs".into() },
            WorkspaceChange::Write { path: "existing.txt".into(), expected_hash: Some(content_hash("before")), content: "after".into() },
            WorkspaceChange::Write { path: "docs/new.md".into(), expected_hash: None, content: "new".into() },
        ]).unwrap();
        assert_eq!(fs::read_to_string(root.join("existing.txt")).unwrap(), "after");
        restore_checkpoint(root_text.clone(), result.checkpoint_id).unwrap();
        assert_eq!(fs::read_to_string(root.join("existing.txt")).unwrap(), "before");
        assert!(!root.join("docs/new.md").exists());
        assert!(!root.join("docs").exists());

        assert!(apply_workspace_changes(root_text.clone(), vec![WorkspaceChange::Write { path: "existing.txt".into(), expected_hash: None, content: "ai".into() }]).unwrap_err().contains("requires an expected hash"));
        let result = apply_workspace_changes(root_text.clone(), vec![WorkspaceChange::Write { path: "existing.txt".into(), expected_hash: Some(content_hash("before")), content: "ai".into() }]).unwrap();
        fs::write(root.join("existing.txt"), "user").unwrap();
        assert!(restore_checkpoint(root_text.clone(), result.checkpoint_id).unwrap_err().contains("changed after"));
        fs::remove_dir_all(root).unwrap();
    }
}

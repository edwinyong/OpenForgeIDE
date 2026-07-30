use std::path::{Component, Path, PathBuf};

pub fn canonical_root(root: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(root);
    path.canonicalize().map_err(|error| format!("Invalid workspace root: {error}"))
}

pub fn existing_path_in_root(root: &str, candidate: &str) -> Result<PathBuf, String> {
    let root = canonical_root(root)?;
    let candidate = PathBuf::from(candidate).canonicalize().map_err(|error| format!("Invalid path: {error}"))?;
    ensure_contained(&root, &candidate)?;
    Ok(candidate)
}

pub fn writable_path_in_root(root: &str, candidate: &str) -> Result<PathBuf, String> {
    let root = canonical_root(root)?;
    let requested = PathBuf::from(candidate);
    let parent = requested.parent().ok_or_else(|| "Path has no parent".to_string())?;
    let parent = parent.canonicalize().map_err(|error| format!("Invalid parent path: {error}"))?;
    ensure_contained(&root, &parent)?;
    let name = requested.file_name().ok_or_else(|| "Path has no file name".to_string())?;
    Ok(parent.join(name))
}

pub fn workspace_path(root: &str, candidate: &str) -> Result<PathBuf, String> {
    let canonical = canonical_root(root)?;
    let requested = PathBuf::from(candidate);
    let relative = if requested.is_absolute() { requested.strip_prefix(&canonical).map_err(|_| "Path escapes the trusted workspace".to_string())?.to_path_buf() } else { requested };
    if relative.as_os_str().is_empty() || relative.components().any(|part| matches!(part, Component::ParentDir | Component::RootDir | Component::Prefix(_))) {
        return Err("Path escapes the trusted workspace".into());
    }
    let target = canonical.join(relative);
    let mut ancestor = target.as_path();
    while !ancestor.exists() { ancestor = ancestor.parent().ok_or_else(|| "Path has no existing parent".to_string())?; }
    ensure_contained(&canonical, &ancestor.canonicalize().map_err(|e| e.to_string())?)?;
    if target.exists() { ensure_contained(&canonical, &target.canonicalize().map_err(|e| e.to_string())?)?; }
    Ok(target)
}

fn ensure_contained(root: &Path, path: &Path) -> Result<(), String> {
    if path == root || path.starts_with(root) { Ok(()) } else { Err("Path escapes the trusted workspace".to_string()) }
}

pub fn is_local_endpoint(value: &str) -> bool {
    url::Url::parse(value).ok().and_then(|url| url.host_str().map(str::to_owned)).map(|host| {
        host == "localhost" || host == "127.0.0.1" || host == "::1"
    }).unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn workspace_paths_cannot_escape() {
        let root = std::env::temp_dir().join(format!("openforge-security-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let root_text = root.to_string_lossy().to_string();
        assert!(workspace_path(&root_text, "src/new/file.ts").unwrap().starts_with(root.canonicalize().unwrap()));
        assert!(workspace_path(&root_text, "../outside.txt").is_err());
        std::fs::remove_dir_all(root).unwrap();
    }
}

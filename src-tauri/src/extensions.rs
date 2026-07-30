use std::{env, fs, io::Cursor, path::PathBuf};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use zip::ZipArchive;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default)] pub description: String,
    #[serde(default)] pub permissions: Vec<String>,
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub async fn search_extensions(query: String) -> Result<Value, String> {
    let query = query.trim();
    let client = Client::new();
    let mut request = client.get("https://open-vsx.org/api/-/search")
        .query(&[("size", "30"), ("sortBy", "downloadCount"), ("sortOrder", "desc"), ("targetPlatform", target_platform())]);
    if !query.is_empty() { request = request.query(&[("query", query)]); }
    request
        .header("User-Agent", "OpenForge-IDE")
        .send().await.map_err(|e| e.to_string())?
        .error_for_status().map_err(|e| e.to_string())?
        .json().await.map_err(|e| e.to_string())
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub async fn install_extension(id: String) -> Result<ExtensionManifest, String> {
    valid_id(&id)?;
    let client = Client::new();
    let url = resolve_download(&client, &id).await?;
    let bytes = client.get(url).header("User-Agent", "OpenForge-IDE").send().await.map_err(|e| e.to_string())?.error_for_status().map_err(|e| e.to_string())?.bytes().await.map_err(|e| e.to_string())?;
    if bytes.len() > 100 * 1024 * 1024 { return Err("Extension package exceeds 100 MB".into()); }
    let mut archive = ZipArchive::new(Cursor::new(bytes)).map_err(|e| e.to_string())?;
    if archive.len() > 20_000 { return Err("Extension package contains too many files".into()); }
    let extensions = extension_directory()?;
    fs::create_dir_all(&extensions).map_err(|e| e.to_string())?;
    let destination = extensions.join(&id);
    let staging = extensions.join(format!(".{id}.installing"));
    if staging.exists() { fs::remove_dir_all(&staging).map_err(|e| e.to_string())?; }
    fs::create_dir_all(&staging).map_err(|e| e.to_string())?;
    let extract_result = (|| -> Result<(), String> { for index in 0..archive.len() {
        let mut entry = archive.by_index(index).map_err(|e| e.to_string())?;
        let relative = entry.enclosed_name().ok_or_else(|| "Extension contains an unsafe path".to_string())?;
        let output = staging.join(relative);
        if entry.is_dir() { fs::create_dir_all(&output).map_err(|e| e.to_string())?; continue; }
        if let Some(parent) = output.parent() { fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
        let mut file = fs::File::create(output).map_err(|e| e.to_string())?;
        std::io::copy(&mut entry, &mut file).map_err(|e| e.to_string())?;
    } Ok(()) })();
    if let Err(error) = extract_result { let _ = fs::remove_dir_all(&staging); return Err(error); }
    let manifest = read_manifest(&id, &staging).inspect_err(|_| { let _ = fs::remove_dir_all(&staging); })?;
    if destination.exists() { fs::remove_dir_all(&destination).map_err(|e| e.to_string())?; }
    fs::rename(staging, destination).map_err(|e| e.to_string())?;
    Ok(manifest)
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn uninstall_extension(id: String) -> Result<(), String> {
    valid_id(&id)?;
    let destination = extension_directory()?.join(id);
    if destination.exists() { fs::remove_dir_all(destination).map_err(|e| e.to_string())?; }
    Ok(())
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn list_extensions() -> Result<Vec<ExtensionManifest>, String> {
    let directory = extension_directory()?;
    if !directory.exists() { return Ok(vec![]); }
    Ok(fs::read_dir(directory).map_err(|e| e.to_string())?.filter_map(Result::ok).filter_map(|entry| {
        let id = entry.file_name().to_string_lossy().to_string();
        read_manifest(&id, &entry.path()).ok()
    }).collect())
}

fn read_manifest(id: &str, directory: &std::path::Path) -> Result<ExtensionManifest, String> {
    let path = [directory.join("extension/package.json"), directory.join("package.json"), directory.join("extension.json")].into_iter().find(|path| path.exists()).ok_or_else(|| "Extension manifest is missing".to_string())?;
    let value: Value = serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    Ok(ExtensionManifest {
        id: id.to_string(),
        name: value.get("displayName").or_else(|| value.get("name")).and_then(Value::as_str).unwrap_or(id).to_string(),
        version: value.get("version").and_then(Value::as_str).unwrap_or("0.0.0").to_string(),
        description: value.get("description").and_then(Value::as_str).unwrap_or_default().to_string(),
        permissions: vec![],
    })
}

fn valid_id(id: &str) -> Result<(), String> {
    let segments: Vec<_> = id.split('.').collect();
    if id.len() <= 160 && segments.len() >= 2 && segments.iter().all(|segment| !segment.is_empty() && segment.chars().all(|character| character.is_ascii_alphanumeric() || matches!(character, '-' | '_'))) { Ok(()) }
    else { Err("Invalid extension identifier".into()) }
}

fn extension_directory() -> Result<PathBuf, String> {
    #[cfg(target_os = "windows")]
    let base = env::var_os("LOCALAPPDATA").map(PathBuf::from);
    #[cfg(target_os = "macos")]
    let base = env::var_os("HOME").map(|home| PathBuf::from(home).join("Library/Application Support"));
    #[cfg(all(unix, not(target_os = "macos")))]
    let base = env::var_os("XDG_DATA_HOME").map(PathBuf::from).or_else(|| env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/share")));
    base.map(|path| path.join("OpenForge/extensions")).ok_or_else(|| "The operating-system user data directory is unavailable".into())
}

fn target_platform() -> &'static str {
    match (env::consts::OS, env::consts::ARCH) {
        ("windows", "x86_64") => "win32-x64",
        ("windows", "aarch64") => "win32-arm64",
        ("macos", "x86_64") => "darwin-x64",
        ("macos", "aarch64") => "darwin-arm64",
        ("linux", "x86_64") => "linux-x64",
        ("linux", "aarch64") => "linux-arm64",
        _ => "universal",
    }
}

async fn resolve_download(client: &Client, id: &str) -> Result<url::Url, String> {
    let (namespace, name) = id.split_once('.').ok_or("Invalid extension identifier")?;
    for platform in [target_platform(), "universal"] {
        let metadata_url = format!("https://open-vsx.org/api/{namespace}/{name}/{platform}/latest");
        let response = client.get(metadata_url).header("User-Agent", "OpenForge-IDE").send().await.map_err(|e| e.to_string())?;
        if response.status() == reqwest::StatusCode::NOT_FOUND { continue; }
        let value: Value = response.error_for_status().map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
        let download = value.pointer("/files/download").and_then(Value::as_str).ok_or("Open VSX package metadata has no download")?;
        let url = url::Url::parse(download).map_err(|e| e.to_string())?;
        if url.scheme() == "https" && url.host_str() == Some("open-vsx.org") { return Ok(url); }
        return Err("Only Open VSX downloads are allowed".into());
    }
    Err(format!("No compatible package is available for {id}"))
}

#[cfg(test)]
mod tests {
    use super::valid_id;

    #[test]
    fn extension_ids_cannot_escape_the_global_store() {
        assert!(valid_id("rust-lang.rust-analyzer").is_ok());
        for id in ["..", ".hidden", "publisher.", "publisher/name", "publisher\\name"] { assert!(valid_id(id).is_err(), "accepted {id}"); }
    }

}

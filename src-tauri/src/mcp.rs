use std::{collections::BTreeMap, fs, path::PathBuf};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use crate::security;

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct McpServer {
    pub id: String,
    pub command: String,
    #[serde(default)] pub args: Vec<String>,
    #[serde(default)] pub env: BTreeMap<String, String>,
    #[serde(default)] pub enabled: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommunityMcpServer {
    pub id: String,
    pub title: String,
    pub description: String,
    pub version: String,
    pub command: String,
    pub args: Vec<String>,
    pub env: BTreeMap<String, String>,
    pub required_inputs: Vec<String>,
    pub installable: bool,
    pub source_url: Option<String>,
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn list_mcp_servers(root: String) -> Result<Vec<McpServer>, String> {
    let root = security::canonical_root(&root)?;
    let path = root.join(".openforge/mcp.json");
    if !path.exists() { return Ok(vec![]); }
    serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn save_mcp_servers(root: String, servers: Vec<McpServer>) -> Result<(), String> {
    let root = security::canonical_root(&root)?;
    if servers.iter().any(|server| server.id.trim().is_empty() || server.command.trim().is_empty()) { return Err("Every MCP server needs a name and command".into()); }
    let dir = root.join(".openforge");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    fs::write(PathBuf::from(dir).join("mcp.json"), serde_json::to_vec_pretty(&servers).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub async fn search_mcp_registry(query: String) -> Result<Vec<CommunityMcpServer>, String> {
    let query = query.trim();
    if query.len() > 100 { return Err("MCP search is limited to 100 characters".into()); }
    let client = Client::new();
    let mut request = client.get("https://registry.modelcontextprotocol.io/v0.1/servers")
        .query(&[("limit", "30"), ("version", "latest")]);
    if !query.is_empty() { request = request.query(&[("search", query)]); }
    let value: Value = request.header("User-Agent", "OpenForge-IDE").send().await.map_err(|e| e.to_string())?.error_for_status().map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
    Ok(value.get("servers").and_then(Value::as_array).into_iter().flatten().filter_map(normalize_registry_server).collect())
}

fn normalize_registry_server(wrapper: &Value) -> Option<CommunityMcpServer> {
    let server = wrapper.get("server")?;
    let id = server.get("name")?.as_str()?.to_string();
    let title = server.get("title").and_then(Value::as_str).unwrap_or(&id).to_string();
    let description = server.get("description").and_then(Value::as_str).unwrap_or_default().to_string();
    let version = server.get("version").and_then(Value::as_str).unwrap_or_default().to_string();
    let source_url = server.pointer("/repository/url").and_then(Value::as_str).filter(|url| url.starts_with("https://")).map(str::to_owned);
    let package = server.get("packages").and_then(Value::as_array).into_iter().flatten().find(|package| {
        package.pointer("/transport/type").and_then(Value::as_str) == Some("stdio") && matches!(package.get("registryType").and_then(Value::as_str), Some("npm" | "pypi"))
    });
    let Some(package) = package else { return Some(CommunityMcpServer { id, title, description, version, command: String::new(), args: vec![], env: BTreeMap::new(), required_inputs: vec![], installable: false, source_url }); };
    let registry_type = package.get("registryType")?.as_str()?;
    let identifier = package.get("identifier")?.as_str()?;
    if !valid_package_identifier(identifier) { return None; }
    let package_version = package.get("version").and_then(Value::as_str).unwrap_or(&version);
    let command = if registry_type == "npm" { "npx" } else { "uvx" }.to_string();
    let mut required_inputs = Vec::new();
    let mut args = fixed_arguments(package.get("runtimeArguments"), &mut required_inputs);
    if registry_type == "npm" && !args.iter().any(|argument| argument == "-y") { args.insert(0, "-y".into()); }
    args.push(if registry_type == "npm" { format!("{identifier}@{package_version}") } else { format!("{identifier}=={package_version}") });
    args.extend(fixed_arguments(package.get("packageArguments"), &mut required_inputs));
    let mut env = BTreeMap::new();
    for variable in package.get("environmentVariables").and_then(Value::as_array).into_iter().flatten() {
        let Some(name) = variable.get("name").and_then(Value::as_str) else { continue; };
        let value = variable.get("value").or_else(|| variable.get("default")).and_then(Value::as_str).unwrap_or_default().to_string();
        if value.is_empty() && variable.get("isRequired").and_then(Value::as_bool).unwrap_or(false) {
            required_inputs.push(if variable.get("isSecret").and_then(Value::as_bool).unwrap_or(false) { format!("{name} (secret)") } else { name.to_string() });
        }
        env.insert(name.to_string(), value);
    }
    Some(CommunityMcpServer { id, title, description, version, command, args, env, required_inputs, installable: true, source_url })
}

fn fixed_arguments(value: Option<&Value>, required_inputs: &mut Vec<String>) -> Vec<String> {
    value.and_then(Value::as_array).into_iter().flatten().filter_map(|argument| {
        let value = argument.get("value").or_else(|| argument.get("default")).and_then(Value::as_str);
        let kind = argument.get("type").and_then(Value::as_str).unwrap_or("positional");
        let name = argument.get("name").or_else(|| argument.get("valueHint")).and_then(Value::as_str);
        if kind == "named" {
            let name = name?;
            let flag = if name.starts_with('-') { name.to_string() } else { format!("--{name}") };
            if let Some(value) = value { Some(format!("{flag}={value}")) }
            else if argument.get("isRequired").and_then(Value::as_bool).unwrap_or(false) { required_inputs.push(name.to_string()); Some(format!("{flag}=<{name}>")) }
            else { None }
        } else if let Some(value) = value { Some(value.to_string()) }
        else if argument.get("isRequired").and_then(Value::as_bool).unwrap_or(false) { let name = name.unwrap_or("argument"); required_inputs.push(name.to_string()); Some(format!("<{name}>")) }
        else { None }
    }).collect()
}

fn valid_package_identifier(identifier: &str) -> bool {
    !identifier.is_empty() && identifier.len() <= 214 && identifier.chars().all(|character| character.is_ascii_alphanumeric() || matches!(character, '@' | '/' | '.' | '-' | '_'))
}

#[cfg(test)]
mod tests {
    use super::normalize_registry_server;
    use serde_json::json;

    #[test]
    fn registry_npm_package_becomes_disabled_reviewable_config() {
        let item = json!({"server":{"name":"io.example/tools","title":"Tools","description":"Useful tools","version":"1.2.3","packages":[{"registryType":"npm","identifier":"@example/mcp","version":"1.2.3","transport":{"type":"stdio"},"runtimeArguments":[{"type":"positional","value":"-y"}],"environmentVariables":[{"name":"TOKEN","isRequired":true}]}]}});
        let server = normalize_registry_server(&item).unwrap();
        assert_eq!(server.command, "npx");
        assert_eq!(server.args, ["-y", "@example/mcp@1.2.3"]);
        assert_eq!(server.required_inputs, ["TOKEN"]);
    }
}

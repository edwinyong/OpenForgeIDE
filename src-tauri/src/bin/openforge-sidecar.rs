use std::{io::{self, BufRead, BufWriter, Write}, sync::Arc};
use openforge_ide_lib::{commands, extensions, history, indexer, mcp, models::{AgentRequest, ChatRequest, EmbeddingRequest}, patches, terminal::TerminalManager, trust};
use parking_lot::Mutex;
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
struct Request { id: u64, method: String, #[serde(default)] params: Value }

type Output = Arc<Mutex<BufWriter<io::Stdout>>>;

#[tokio::main]
async fn main() {
    let output = Arc::new(Mutex::new(BufWriter::new(io::stdout())));
    let terminals = TerminalManager::default();
    for line in io::stdin().lock().lines().map_while(Result::ok) {
        let request = match serde_json::from_str::<Request>(&line) {
            Ok(value) => value,
            Err(error) => { send(&output, json!({ "error": error.to_string() })); continue; }
        };
        let id = request.id;
        match dispatch(request, &terminals, &output).await {
            Ok(result) => send(&output, json!({ "id": id, "result": result })),
            Err(error) => send(&output, json!({ "id": id, "error": error }))
        }
    }
}

async fn dispatch(request: Request, terminals: &TerminalManager, output: &Output) -> Result<Value, String> {
    let p = request.params;
    match request.method.as_str() {
        "protocol_info" => Ok(json!({
            "protocolVersion": 1,
            "product": "OpenForge",
            "version": env!("CARGO_PKG_VERSION"),
            "pid": std::process::id(),
            "capabilities": ["chat", "agent", "workspaceRead", "workspaceEdits", "models", "providerSecrets", "index", "mcp", "checkpoints", "workspaceTrust"]
        })),
        "open_workspace" => value(commands::open_workspace(string(&p, "root")?).await),
        "list_directory" => value(commands::list_directory(string(&p, "root")?, string(&p, "path")?).await),
        "read_text_file" => value(commands::read_text_file(string(&p, "root")?, string(&p, "path")?)),
        "write_text_file" => value(commands::write_text_file(string(&p, "root")?, string(&p, "path")?, string(&p, "contents")?)),
        "search_workspace" => value(commands::search_workspace(string(&p, "root")?, string(&p, "query")?, optional_usize(&p, "maxResults"))),
        "find_files" => value(commands::find_files(string(&p, "root")?, string(&p, "query")?, optional_usize(&p, "maxResults"))),
        "git_status" => value(commands::git_status(string(&p, "root")?)),
        "git_diff" => value(commands::git_diff(string(&p, "root")?)),
        "git_stage_all" => value(commands::git_stage_all(string(&p, "root")?)),
        "git_commit" => value(commands::git_commit(string(&p, "root")?, string(&p, "message")?)),
        "git_branches" => value(commands::git_branches(string(&p, "root")?)),
        "git_checkout" => value(commands::git_checkout(string(&p, "root")?, string(&p, "branch")?)),
        "git_pull" => value(commands::git_pull(string(&p, "root")?)),
        "git_push" => value(commands::git_push(string(&p, "root")?)),
        "github_items" => value(commands::github_items(string(&p, "root")?, string(&p, "kind")?).await),
        "save_provider_secret" => value(commands::save_provider_secret(string(&p, "providerId")?, string(&p, "secret")?)),
        "has_provider_secret" => value(commands::has_provider_secret(string(&p, "providerId")?)),
        "delete_provider_secret" => value(commands::delete_provider_secret(string(&p, "providerId")?)),
        "save_github_secret" => value(commands::save_github_secret(string(&p, "secret")?)),
        "list_models" => value(commands::list_models(string(&p, "providerId")?, string(&p, "baseUrl")?).await),
        "chat_completion" => {
            let chat: ChatRequest = serde_json::from_value(p.get("request").cloned().ok_or("Missing request")?).map_err(|e| e.to_string())?;
            value(commands::chat_completion(chat).await)
        },
        "create_embeddings" => {
            let embedding: EmbeddingRequest = serde_json::from_value(p.get("request").cloned().ok_or("Missing request")?).map_err(|e| e.to_string())?;
            value(commands::create_embeddings(embedding).await)
        },
        "agent_completion" => {
            let agent: AgentRequest = serde_json::from_value(p.get("request").cloned().ok_or("Missing request")?).map_err(|e| e.to_string())?;
            value(commands::agent_completion(agent).await)
        },
        "create_terminal" => {
            let sink = output.clone();
            value(terminals.create(string(&p, "cwd")?, move |payload| send(&sink, json!({ "event": "terminal-output", "payload": payload }))))
        },
        "terminal_write" => value(terminals.write(&string(&p, "sessionId")?, &string(&p, "data")?)),
        "terminal_resize" => value(terminals.resize(&string(&p, "sessionId")?, u16_value(&p, "cols")?, u16_value(&p, "rows")?)),
        "close_terminal" => { terminals.close(&string(&p, "sessionId")?); Ok(Value::Null) },
        "rebuild_index" => value(indexer::rebuild_index(string(&p, "root")?)),
        "query_index" => value(indexer::query_index(string(&p, "root")?, string(&p, "query")?, optional_usize(&p, "limit"))),
        "pending_embedding_chunks" => value(indexer::pending_embedding_chunks(string(&p, "root")?, optional_usize(&p, "limit"))),
        "save_code_embeddings" => value(indexer::save_code_embeddings(string(&p, "root")?, serde_json::from_value(p.get("embeddings").cloned().unwrap_or_else(|| json!([]))).map_err(|e| e.to_string())?)),
        "query_semantic_index" => value(indexer::query_semantic_index(string(&p, "root")?, serde_json::from_value(p.get("embedding").cloned().unwrap_or_else(|| json!([]))).map_err(|e| e.to_string())?, optional_usize(&p, "limit"))),
        "apply_changes" => value(patches::apply_changes(string(&p, "root")?, serde_json::from_value(p.get("changes").cloned().unwrap_or_else(|| json!([]))).map_err(|e| e.to_string())?)),
        "apply_workspace_changes" => value(patches::apply_workspace_changes(string(&p, "root")?, serde_json::from_value(p.get("changes").cloned().unwrap_or_else(|| json!([]))).map_err(|e| e.to_string())?)),
        "restore_checkpoint" => value(patches::restore_checkpoint(string(&p, "root")?, string(&p, "checkpointId")?)),
        "list_checkpoints" => value(patches::list_checkpoints(string(&p, "root")?)),
        "list_mcp_servers" => value(mcp::list_mcp_servers(string(&p, "root")?)),
        "save_mcp_servers" => value(mcp::save_mcp_servers(string(&p, "root")?, serde_json::from_value(p.get("servers").cloned().unwrap_or_else(|| json!([]))).map_err(|e| e.to_string())?)),
        "search_mcp_registry" => value(mcp::search_mcp_registry(string(&p, "query")?).await),
        "list_extensions" => value(extensions::list_extensions()),
        "search_extensions" => value(extensions::search_extensions(string(&p, "query")?).await),
        "install_extension" => value(extensions::install_extension(string(&p, "id")?).await),
        "uninstall_extension" => value(extensions::uninstall_extension(string(&p, "id")?)),
        "get_workspace_trust" => value(trust::get_workspace_trust(string(&p, "root")?)),
        "set_workspace_trust" => value(trust::set_workspace_trust(string(&p, "root")?, boolean(&p, "trusted")?)),
        "create_conversation" => value(history::create_conversation(string(&p, "workspaceRoot")?, string(&p, "title")?)),
        "list_conversations" => value(history::list_conversations(string(&p, "workspaceRoot")?)),
        "delete_conversation" => value(history::delete_conversation(string(&p, "conversationId")?)),
        "list_messages" => value(history::list_messages(string(&p, "conversationId")?)),
        "save_message" => value(history::save_message(serde_json::from_value(p.get("message").cloned().ok_or("Missing message")?).map_err(|e| e.to_string())?)),
        "mark_message_reverted" => value(history::mark_message_reverted(string(&p, "messageId")?)),
        "set_message_embedding" => value(history::set_message_embedding(string(&p, "messageId")?, serde_json::from_value(p.get("embedding").cloned().ok_or("Missing embedding")?).map_err(|e| e.to_string())?)),
        "search_history" => value(history::search_history(string(&p, "workspaceRoot")?, string(&p, "query")?, p.get("embedding").cloned().map(serde_json::from_value).transpose().map_err(|e| e.to_string())?, optional_usize(&p, "limit"))),
        _ => Err(format!("Unknown method: {}", request.method))
    }
}

fn value<T: serde::Serialize>(result: Result<T, String>) -> Result<Value, String> {
    serde_json::to_value(result?).map_err(|e| e.to_string())
}

fn string(value: &Value, key: &str) -> Result<String, String> {
    value.get(key).and_then(Value::as_str).map(str::to_owned).ok_or_else(|| format!("Missing {key}"))
}

fn boolean(value: &Value, key: &str) -> Result<bool, String> {
    value.get(key).and_then(Value::as_bool).ok_or_else(|| format!("Missing {key}"))
}

fn u16_value(value: &Value, key: &str) -> Result<u16, String> {
    value.get(key).and_then(Value::as_u64).and_then(|v| u16::try_from(v).ok()).ok_or_else(|| format!("Invalid {key}"))
}

fn optional_usize(value: &Value, key: &str) -> Option<usize> {
    value.get(key).and_then(Value::as_u64).and_then(|v| usize::try_from(v).ok())
}

fn send(output: &Output, message: Value) {
    let mut writer = output.lock();
    let _ = serde_json::to_writer(&mut *writer, &message);
    let _ = writer.write_all(b"\n");
    let _ = writer.flush();
}

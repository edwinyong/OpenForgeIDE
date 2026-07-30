use std::{collections::HashMap, env, fs, path::PathBuf};
use chrono::Utc;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    pub id: String,
    pub workspace_root: String,
    pub title: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredMessage {
    pub id: String,
    pub conversation_id: String,
    pub role: String,
    pub content: String,
    pub created_at: i64,
    pub checkpoint_id: Option<String>,
    pub reverted_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMemoryHit {
    pub message_id: String,
    pub conversation_id: String,
    pub role: String,
    pub content: String,
    pub score: f32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveMessage {
    pub conversation_id: String,
    pub role: String,
    pub content: String,
    pub checkpoint_id: Option<String>,
    pub embedding: Option<Vec<f32>>,
}

fn data_dir() -> PathBuf {
    if let Some(path) = env::var_os("OPENFORGE_DATA_DIR") { return PathBuf::from(path); }
    #[cfg(target_os = "windows")]
    if let Some(path) = env::var_os("LOCALAPPDATA") { return PathBuf::from(path).join("OpenForge"); }
    #[cfg(target_os = "macos")]
    if let Some(path) = env::var_os("HOME") { return PathBuf::from(path).join("Library/Application Support/OpenForge"); }
    if let Some(path) = env::var_os("XDG_DATA_HOME") { return PathBuf::from(path).join("openforge"); }
    env::var_os("HOME").map(PathBuf::from).unwrap_or_else(env::temp_dir).join(".openforge")
}

fn database() -> Result<Connection, String> {
    let dir = data_dir();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let conn = Connection::open(dir.join("history.sqlite3")).map_err(|e| e.to_string())?;
    conn.query_row("PRAGMA journal_mode=WAL", [], |row| row.get::<_, String>(0)).map_err(|e| e.to_string())?;
    conn.execute_batch(r#"
      PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS conversations(
        id TEXT PRIMARY KEY,
        workspace_root TEXT NOT NULL,
        title TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS messages(
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        checkpoint_id TEXT,
        reverted_at INTEGER,
        embedding BLOB
      );
      CREATE INDEX IF NOT EXISTS messages_conversation_created ON messages(conversation_id, created_at);
      CREATE VIRTUAL TABLE IF NOT EXISTS chat_fts USING fts5(message_id UNINDEXED, conversation_id UNINDEXED, content, tokenize='unicode61');
    "#).map_err(|e| e.to_string())?;
    Ok(conn)
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn create_conversation(workspace_root: String, title: String) -> Result<Conversation, String> {
    let conn = database()?;
    let now = Utc::now().timestamp_millis();
    let conversation = Conversation {
        id: Uuid::new_v4().to_string(),
        workspace_root,
        title: if title.trim().is_empty() { "New chat".into() } else { title.trim().chars().take(120).collect() },
        created_at: now,
        updated_at: now,
    };
    conn.execute("INSERT INTO conversations(id,workspace_root,title,created_at,updated_at) VALUES(?1,?2,?3,?4,?5)", params![conversation.id, conversation.workspace_root, conversation.title, now, now]).map_err(|e| e.to_string())?;
    Ok(conversation)
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn list_conversations(workspace_root: String) -> Result<Vec<Conversation>, String> {
    let conn = database()?;
    let mut stmt = conn.prepare("SELECT id,workspace_root,title,created_at,updated_at FROM conversations WHERE workspace_root=?1 ORDER BY updated_at DESC LIMIT 200").map_err(|e| e.to_string())?;
    let rows = stmt.query_map([workspace_root], |row| Ok(Conversation { id: row.get(0)?, workspace_root: row.get(1)?, title: row.get(2)?, created_at: row.get(3)?, updated_at: row.get(4)? })).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn delete_conversation(conversation_id: String) -> Result<(), String> {
    let mut conn = database()?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM chat_fts WHERE conversation_id=?1", [&conversation_id]).map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM conversations WHERE id=?1", [&conversation_id]).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn list_messages(conversation_id: String) -> Result<Vec<StoredMessage>, String> {
    let conn = database()?;
    let mut stmt = conn.prepare("SELECT id,conversation_id,role,content,created_at,checkpoint_id,reverted_at FROM messages WHERE conversation_id=?1 ORDER BY created_at,id").map_err(|e| e.to_string())?;
    let rows = stmt.query_map([conversation_id], message_from_row).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn save_message(message: SaveMessage) -> Result<StoredMessage, String> {
    if !matches!(message.role.as_str(), "user" | "assistant" | "system") { return Err("Invalid chat role".into()); }
    if message.content.trim().is_empty() { return Err("Chat message cannot be empty".into()); }
    let mut conn = database()?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let id = Uuid::new_v4().to_string();
    let now = Utc::now().timestamp_millis();
    let blob = message.embedding.as_deref().map(vector_blob);
    tx.execute("INSERT INTO messages(id,conversation_id,role,content,created_at,checkpoint_id,embedding) VALUES(?1,?2,?3,?4,?5,?6,?7)", params![id, message.conversation_id, message.role, message.content, now, message.checkpoint_id, blob]).map_err(|e| e.to_string())?;
    tx.execute("INSERT INTO chat_fts(message_id,conversation_id,content) VALUES(?1,?2,?3)", params![id, message.conversation_id, message.content]).map_err(|e| e.to_string())?;
    tx.execute("UPDATE conversations SET updated_at=?1, title=CASE WHEN title='New chat' AND ?2='user' THEN substr(?3,1,80) ELSE title END WHERE id=?4", params![now, message.role, message.content, message.conversation_id]).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(StoredMessage { id, conversation_id: message.conversation_id, role: message.role, content: message.content, created_at: now, checkpoint_id: message.checkpoint_id, reverted_at: None })
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn mark_message_reverted(message_id: String) -> Result<(), String> {
    let conn = database()?;
    let changed = conn.execute("UPDATE messages SET reverted_at=?1 WHERE id=?2 AND checkpoint_id IS NOT NULL", params![Utc::now().timestamp_millis(), message_id]).map_err(|e| e.to_string())?;
    if changed == 0 { return Err("Message has no reversible checkpoint".into()); }
    Ok(())
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn set_message_embedding(message_id: String, embedding: Vec<f32>) -> Result<(), String> {
    if embedding.is_empty() { return Err("Embedding cannot be empty".into()); }
    let conn = database()?;
    let changed = conn.execute("UPDATE messages SET embedding=?1 WHERE id=?2", params![vector_blob(&embedding), message_id]).map_err(|e| e.to_string())?;
    if changed == 0 { return Err("Chat message not found".into()); }
    Ok(())
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn search_history(workspace_root: String, query: String, embedding: Option<Vec<f32>>, limit: Option<usize>) -> Result<Vec<ChatMemoryHit>, String> {
    let conn = database()?;
    let cap = limit.unwrap_or(12).clamp(1, 50);
    let mut hits = HashMap::<String, ChatMemoryHit>::new();
    let fts_query = query.split_whitespace().filter(|term| term.chars().any(char::is_alphanumeric)).take(12).map(|term| format!("\"{}\"", term.replace('"', "\"\""))).collect::<Vec<_>>().join(" OR ");
    if !fts_query.is_empty() {
        let mut stmt = conn.prepare("SELECT m.id,m.conversation_id,m.role,m.content,bm25(chat_fts) FROM chat_fts JOIN messages m ON m.id=chat_fts.message_id JOIN conversations c ON c.id=m.conversation_id WHERE chat_fts MATCH ?1 AND c.workspace_root=?2 ORDER BY bm25(chat_fts) LIMIT ?3").map_err(|e| e.to_string())?;
        let rows = stmt.query_map(params![fts_query, workspace_root, cap as i64], |row| Ok(ChatMemoryHit { message_id: row.get(0)?, conversation_id: row.get(1)?, role: row.get(2)?, content: row.get(3)?, score: -(row.get::<_, f64>(4)? as f32) })).map_err(|e| e.to_string())?;
        for hit in rows.flatten() { hits.insert(hit.message_id.clone(), hit); }
    }
    if let Some(query_vector) = embedding.filter(|value| !value.is_empty()) {
        let mut stmt = conn.prepare("SELECT m.id,m.conversation_id,m.role,m.content,m.embedding FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.workspace_root=?1 AND m.embedding IS NOT NULL ORDER BY m.created_at DESC LIMIT 5000").map_err(|e| e.to_string())?;
        let rows = stmt.query_map([workspace_root], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?, row.get::<_, String>(3)?, row.get::<_, Vec<u8>>(4)?))).map_err(|e| e.to_string())?;
        for row in rows.flatten() {
            let vector = blob_vector(&row.4);
            if vector.len() != query_vector.len() { continue; }
            let score = cosine(&query_vector, &vector);
            hits.entry(row.0.clone()).and_modify(|hit| hit.score += score).or_insert(ChatMemoryHit { message_id: row.0, conversation_id: row.1, role: row.2, content: row.3, score });
        }
    }
    let mut values = hits.into_values().collect::<Vec<_>>();
    values.sort_by(|a, b| b.score.total_cmp(&a.score));
    values.truncate(cap);
    Ok(values)
}

fn message_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<StoredMessage> {
    Ok(StoredMessage { id: row.get(0)?, conversation_id: row.get(1)?, role: row.get(2)?, content: row.get(3)?, created_at: row.get(4)?, checkpoint_id: row.get(5)?, reverted_at: row.get(6)? })
}

fn vector_blob(vector: &[f32]) -> Vec<u8> { vector.iter().flat_map(|value| value.to_le_bytes()).collect() }
fn blob_vector(blob: &[u8]) -> Vec<f32> { blob.chunks_exact(4).map(|chunk| f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]])).collect() }
fn cosine(a: &[f32], b: &[f32]) -> f32 {
    let (mut dot, mut aa, mut bb) = (0.0, 0.0, 0.0);
    for (left, right) in a.iter().zip(b) { dot += left * right; aa += left * left; bb += right * right; }
    if aa == 0.0 || bb == 0.0 { 0.0 } else { dot / (aa.sqrt() * bb.sqrt()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn vectors_round_trip_and_rank() {
        let input = vec![0.25, -1.5, 3.0];
        assert_eq!(blob_vector(&vector_blob(&input)), input);
        assert!((cosine(&[1.0, 0.0], &[1.0, 0.0]) - 1.0).abs() < 0.0001);
        assert_eq!(cosine(&[1.0, 0.0], &[0.0, 1.0]), 0.0);
    }
}

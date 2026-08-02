use std::{collections::{HashMap, HashSet}, fs, path::Path};
use ignore::WalkBuilder;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use crate::security;

const MAX_INDEX_FILE: u64 = 2 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexStats { pub files: usize, pub chunks: usize, pub skipped: usize }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexedHit { pub relative_path: String, pub line: usize, pub preview: String, pub score: f64 }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbeddingChunk { pub path: String, pub line: usize, pub content: String, pub hash: String }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeEmbedding { pub path: String, pub line: usize, pub hash: String, pub embedding: Vec<f32> }

fn database(root: &Path) -> Result<Connection, String> {
    let dir = root.join(".openforge");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let conn = Connection::open(dir.join("index.sqlite3")).map_err(|e| e.to_string())?;
    conn.query_row("PRAGMA journal_mode=WAL", [], |row| row.get::<_, String>(0)).map_err(|e| e.to_string())?;
    conn.execute_batch(r#"
      CREATE TABLE IF NOT EXISTS files(path TEXT PRIMARY KEY, hash TEXT NOT NULL, modified INTEGER NOT NULL);
      CREATE VIRTUAL TABLE IF NOT EXISTS chunks USING fts5(path UNINDEXED, line UNINDEXED, content, tokenize='unicode61');
      CREATE TABLE IF NOT EXISTS code_embeddings(path TEXT NOT NULL, line INTEGER NOT NULL, hash TEXT NOT NULL, embedding BLOB NOT NULL, PRIMARY KEY(path,line));
    "#).map_err(|e| e.to_string())?;
    Ok(conn)
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn rebuild_index(root: String) -> Result<IndexStats, String> {
    let root = security::canonical_root(&root)?;
    let mut conn = database(&root)?;
    let known = {
        let mut stmt = conn.prepare("SELECT path,hash,modified FROM files").map_err(|e| e.to_string())?;
        let values = stmt.query_map([], |row| Ok((row.get::<_, String>(0)?, (row.get::<_, String>(1)?, row.get::<_, i64>(2)?)))).map_err(|e| e.to_string())?.collect::<Result<HashMap<_, _>, _>>().map_err(|e| e.to_string())?;
        values
    };
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let mut stats = IndexStats { files: 0, chunks: 0, skipped: 0 };
    let mut seen = HashSet::new();
    for entry in WalkBuilder::new(&root).hidden(false).git_ignore(true).git_global(true).git_exclude(true).build().filter_map(Result::ok) {
        if !entry.file_type().map(|t| t.is_file()).unwrap_or(false) { continue; }
        let path = entry.path();
        if path.components().any(|c| c.as_os_str() == ".openforge") { continue; }
        let meta = match entry.metadata() { Ok(v) => v, Err(_) => { stats.skipped += 1; continue; } };
        if meta.len() > MAX_INDEX_FILE { stats.skipped += 1; continue; }
        let rel = path.strip_prefix(&root).unwrap_or(path).to_string_lossy().replace('\\', "/");
        if is_sensitive_context_path(&rel) { stats.skipped += 1; continue; }
        seen.insert(rel.clone());
        stats.files += 1;
        let modified = meta.modified().ok().and_then(|v| v.duration_since(std::time::UNIX_EPOCH).ok()).map(|v| v.as_millis() as i64).unwrap_or(0);
        if known.get(&rel).is_some_and(|(_, old_modified)| *old_modified == modified) { continue; }
        let text = match fs::read_to_string(path) { Ok(v) => v, Err(_) => { stats.skipped += 1; continue; } };
        let hash = crate::patches::content_hash(&text);
        if known.get(&rel).is_some_and(|(old_hash, _)| old_hash == &hash) {
            tx.execute("UPDATE files SET modified=?1 WHERE path=?2", params![modified, rel]).map_err(|e| e.to_string())?;
            continue;
        }
        tx.execute("DELETE FROM chunks WHERE path=?1", [&rel]).map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM code_embeddings WHERE path=?1", [&rel]).map_err(|e| e.to_string())?;
        tx.execute("INSERT INTO files(path,hash,modified) VALUES(?1,?2,?3) ON CONFLICT(path) DO UPDATE SET hash=excluded.hash,modified=excluded.modified", params![rel, hash, modified]).map_err(|e| e.to_string())?;
        let lines: Vec<&str> = text.lines().collect();
        for start in (0..lines.len()).step_by(80) {
            let end = (start + 100).min(lines.len());
            let content = lines[start..end].join("\n");
            tx.execute("INSERT INTO chunks(path,line,content) VALUES(?1,?2,?3)", params![rel, start + 1, content]).map_err(|e| e.to_string())?;
            stats.chunks += 1;
        }
    }
    for removed in known.keys().filter(|path| !seen.contains(*path)) {
        tx.execute("DELETE FROM chunks WHERE path=?1", [removed]).map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM code_embeddings WHERE path=?1", [removed]).map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM files WHERE path=?1", [removed]).map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(stats)
}

fn is_sensitive_context_path(relative: &str) -> bool {
    let normalized = relative.replace('\\', "/").to_lowercase();
    let parts = normalized.split('/').collect::<Vec<_>>();
    if parts.iter().any(|part| matches!(*part, ".git" | ".openforge" | ".ssh" | ".aws")) { return true; }
    let name = parts.last().copied().unwrap_or_default();
    name == ".env" || name.starts_with(".env.") || matches!(name, ".npmrc" | ".pypirc" | ".netrc" | "_netrc" | ".git-credentials" | "credentials" | "credentials.json" | "credentials.toml" | "secrets.json" | "secrets.yaml" | "secrets.yml" | "secrets.toml") ||
        (name.starts_with("client_secret") && name.ends_with(".json")) ||
        name.starts_with("id_rsa") || name.starts_with("id_ed25519") || [".pem", ".key", ".p12", ".pfx", ".jks", ".keystore"].iter().any(|suffix| name.ends_with(suffix))
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn query_index(root: String, query: String, limit: Option<usize>) -> Result<Vec<IndexedHit>, String> {
    let root = security::canonical_root(&root)?;
    let conn = database(&root)?;
    let mut stmt = conn.prepare("SELECT path,line,snippet(chunks,2,'','', ' … ', 18),bm25(chunks) FROM chunks WHERE chunks MATCH ?1 ORDER BY bm25(chunks) LIMIT ?2").map_err(|e| e.to_string())?;
    let rows = stmt.query_map(params![query, limit.unwrap_or(20).min(100)], |row| Ok(IndexedHit { relative_path: row.get(0)?, line: row.get(1)?, preview: row.get(2)?, score: row.get(3)? })).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>,_>>().map_err(|e| e.to_string())
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn pending_embedding_chunks(root: String, limit: Option<usize>) -> Result<Vec<EmbeddingChunk>, String> {
    let root = security::canonical_root(&root)?;
    let conn = database(&root)?;
    let mut known = HashMap::new();
    {
        let mut stmt = conn.prepare("SELECT path,line,hash FROM code_embeddings").map_err(|e| e.to_string())?;
        for row in stmt.query_map([], |row| Ok(((row.get::<_, String>(0)?, row.get::<_, usize>(1)?), row.get::<_, String>(2)?))).map_err(|e| e.to_string())?.flatten() { known.insert(row.0, row.1); }
    }
    let mut stmt = conn.prepare("SELECT path,line,content FROM chunks ORDER BY path,line").map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, usize>(1)?, row.get::<_, String>(2)?))).map_err(|e| e.to_string())?;
    let mut chunks = Vec::new();
    for row in rows.flatten() {
        let hash = crate::patches::content_hash(&row.2);
        if known.get(&(row.0.clone(), row.1)) == Some(&hash) { continue; }
        chunks.push(EmbeddingChunk { path: row.0, line: row.1, content: row.2, hash });
        if chunks.len() >= limit.unwrap_or(32).clamp(1, 64) { break; }
    }
    Ok(chunks)
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn save_code_embeddings(root: String, embeddings: Vec<CodeEmbedding>) -> Result<(), String> {
    let root = security::canonical_root(&root)?;
    let mut conn = database(&root)?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    for item in embeddings {
        if item.embedding.is_empty() { continue; }
        let blob = item.embedding.iter().flat_map(|value| value.to_le_bytes()).collect::<Vec<_>>();
        tx.execute("INSERT INTO code_embeddings(path,line,hash,embedding) VALUES(?1,?2,?3,?4) ON CONFLICT(path,line) DO UPDATE SET hash=excluded.hash,embedding=excluded.embedding", params![item.path, item.line, item.hash, blob]).map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())
}

#[cfg_attr(feature = "tauri-app", tauri::command)]
pub fn query_semantic_index(root: String, embedding: Vec<f32>, limit: Option<usize>) -> Result<Vec<IndexedHit>, String> {
    if embedding.is_empty() { return Ok(Vec::new()); }
    let root = security::canonical_root(&root)?;
    let conn = database(&root)?;
    let mut stmt = conn.prepare("SELECT e.path,e.line,c.content,e.embedding FROM code_embeddings e JOIN chunks c ON c.path=e.path AND c.line=e.line").map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, usize>(1)?, row.get::<_, String>(2)?, row.get::<_, Vec<u8>>(3)?))).map_err(|e| e.to_string())?;
    let mut hits = rows.flatten().filter_map(|(path, line, content, blob)| {
        let vector = blob.chunks_exact(4).map(|chunk| f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]])).collect::<Vec<_>>();
        if vector.len() != embedding.len() { return None; }
        let score = cosine(&embedding, &vector) as f64;
        Some(IndexedHit { relative_path: path, line, preview: content.lines().take(18).collect::<Vec<_>>().join("\n"), score })
    }).collect::<Vec<_>>();
    hits.sort_by(|a, b| b.score.total_cmp(&a.score));
    hits.truncate(limit.unwrap_or(20).clamp(1, 100));
    Ok(hits)
}

fn cosine(a: &[f32], b: &[f32]) -> f32 {
    let (mut dot, mut aa, mut bb) = (0.0, 0.0, 0.0);
    for (left, right) in a.iter().zip(b) { dot += left * right; aa += left * left; bb += right * right; }
    if aa == 0.0 || bb == 0.0 { 0.0 } else { dot / (aa.sqrt() * bb.sqrt()) }
}

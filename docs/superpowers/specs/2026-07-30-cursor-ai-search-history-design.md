# Cursor-style AI edits, search, and history

## Goal

OpenForge will expose fast native Git decorations, fast file/code search, persistent searchable AI conversations, safe AI filesystem operations, and reversible edit review. The implementation keeps Rust as the trusted boundary and uses native Code-OSS behavior wherever it already exists.

## Source control and search

Code-OSS's Git extension owns Explorer and Source Control decorations: added files are green, modified files yellow, and deleted files red. Native Code-OSS filename search and ripgrep text search remain the interactive search path. The Rust index supplements them for AI retrieval with an incremental SQLite FTS5 index. Index records are refreshed only for files whose size or modification timestamp changed and removed when files disappear.

Semantic retrieval is optional and never blocks lexical search. OpenForge calls the configured OpenAI-compatible `/embeddings` endpoint with a separate embedding model. Embeddings are stored as compact binary vectors in SQLite and ranked with cosine similarity. If the endpoint or model is unavailable, FTS5 results are returned immediately.

## Chat history and memory

Conversations, messages, timestamps, workspace identity, model identity, checkpoint links, revert state, and message embeddings are stored in an AppData SQLite database. The UI loads recent conversations on startup and can switch, create, rename, and delete conversations. AI context retrieval combines current-workspace code matches with semantically similar prior messages; FTS5 is the fallback.

## AI tools and safety

The Rust sidecar exposes contained filesystem tools for reading, listing, searching, creating folders, creating/updating text files, and deleting files or empty folders. All paths pass the existing workspace containment checks. Mutations run as one reviewed change set, create a checkpoint first, write atomically, and return exact affected paths and hashes. Deletes are represented in the checkpoint and are recoverable.

The agent receives a bounded tool schema and iterates only up to the configured maximum. Read/search operations may run automatically. Writes, deletes, folder creation, and commands follow the user's approval settings. Tool errors are returned to the model without bypassing containment or approval.

## Review and revert

Applied AI edits are grouped by assistant response. Changed ranges receive native editor decorations and CodeLens actions for Keep and Undo. Keep removes the pending review marker without changing content. Undo restores that hunk when its current content still matches the AI output. Keep All and Undo All operate on the response.

Each response with mutations shows Revert in chat. Revert restores its Rust checkpoint only if affected files still match the recorded post-edit hashes; otherwise it reports the conflict instead of overwriting later work. Revert state is persisted in SQLite.

## Performance and failure behavior

Filename and text search return before embeddings. Indexing is incremental, ignores generated and Git-ignored files, caps file size, batches SQLite writes, and uses WAL mode. Embedding requests are batched and cached by content hash. Corrupt or unavailable history databases fail closed with a visible diagnostic while the editor and native search continue working.

## Verification

Tests cover path containment, create/update/delete restore, conflicting revert refusal, incremental index removal/update, FTS chat retrieval, embedding serialization/ranking, and Git status labels. Frontend checks cover decorations, per-hunk review actions, response-level revert, and restored chat history.

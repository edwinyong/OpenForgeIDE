# OpenForge implementation status

## Implemented vertical slices
- Responsive workbench, editor, terminal, Git, search and provider UI.
- Guarded native filesystem IPC and atomic writes.
- OpenAI-compatible local/remote provider calls with OS credential storage.
- PTY sessions and managed child-process supervisor for language servers, tasks and MCP stdio processes.
- SQLite FTS5 code index with incremental-ready schema and query API.
- Hash-checked multi-file changes and checkpoint creation.
- Workspace trust, MCP server configuration and extension-manifest discovery.
- CI, release workflow and security documentation.

## Still requiring production hardening
- Complete LSP JSON-RPC client feature mapping and automatic server installers.
- DAP UI and adapters.
- Embedding/vector backends and semantic ranker.
- Full autonomous loop with provider-specific streaming tool calls.
- MCP protocol session implementation beyond process/config management.
- Extension sandbox/WASM runtime and VS Code compatibility.
- Platform signing credentials, notarization and updater endpoint.

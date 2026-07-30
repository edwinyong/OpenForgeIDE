# Architecture

## Process model

```text
React + Monaco + xterm.js webview
             │
          Tauri IPC
             │
Rust application core
├── guarded workspace filesystem
├── ignore-aware repository search
├── Git adapter
├── PTY process manager
├── model-provider adapter
├── credential-vault adapter
└── future: LSP, DAP, indexer, MCP, agent, patch engine
```

## Design rules

1. The webview never receives unrestricted filesystem or shell access.
2. Every path-bearing command canonicalizes the workspace root and validates containment.
3. Model requests are made by Rust so saved provider credentials are not exposed to ordinary frontend code.
4. Autonomous writes and commands must be represented as structured operations and reviewed before execution.
5. Editor state is independent from visible editor groups so split editors can share one document model.
6. Provider capabilities must be explicit; model-name guessing is only a fallback.

## Next implementation modules

### `forge-lsp`

- JSON-RPC process transport
- initialize/shutdown lifecycle
- document synchronization
- Monaco adapters for completion, hover, definitions, references, rename, symbols, semantic tokens, diagnostics, formatting, and code actions

### `forge-indexer`

- ignore hierarchy
- Tree-sitter language registry
- symbol-aware chunks
- SQLite FTS5 metadata
- embedding provider interface
- incremental hash-based updates
- hybrid lexical/semantic retrieval

### `forge-agent`

- Ask, Edit, Agent, and Plan state machines
- structured tool schemas
- permission classes
- bounded loops, cancellation, timeouts, and audit trail
- context budget allocator

### `forge-patch`

- expected-content hash
- unified patch parser
- in-memory validation
- atomic multi-file commit
- checkpoint and restore
- format, diagnostics, and test validation

### `forge-mcp`

- stdio and streamable HTTP transports
- capability negotiation
- tools, resources, and prompts
- server-scoped permissions
- executable origin and environment review

### `forge-extensions`

- declarative extension manifest
- language server, theme, snippet, command, MCP, and agent-tool contributions
- capability-based permissions
- WASM extension runtime
- later: limited VS Code web extension bridge

## Suggested milestone order

1. Harden workspace/file operations and add file watcher.
2. Add LSP for Rust, TypeScript, and Python.
3. Add streaming OpenAI-compatible requests and cancellation.
4. Implement structured inline edit with Monaco diff review.
5. Add agent tools, approval flow, and checkpoints.
6. Add syntax-aware codebase index and retrieval.
7. Add MCP.
8. Add DAP and extension packages.
9. Add release signing, update channels, SBOM, and reproducibility.

# Architecture

## Process model

```text
Code-OSS workbench
  |-- native editor groups, tabs, terminal, Git, debug, tasks, settings
  |-- VS Code extension host
        |-- bundled openforge.openforge extension
              |-- Secondary Side Bar AI view and typed commands
              |-- workspace-trust and multi-root routing
              `-- private newline-delimited JSON-RPC over stdio
                    `-- Rust openforge-sidecar
                          |-- provider HTTP and credential vault
                          |-- guarded workspace/index/checkpoint operations
                          `-- MCP and agent services
```

The React, Monaco, xterm.js, and Electron shell remains a development preview while OpenForge-specific workflows migrate into the bundled extension. It is not a second production IDE implementation.

## Ownership

- Code-OSS owns standard IDE behavior. OpenForge does not reimplement tabs, split groups, keybindings, the terminal, Git, debugging, tasks, settings, themes, or the extension host.
- The OpenForge extension owns AI UI, provider selection, model context, explicit commands, and presentation of sidecar state.
- The Rust sidecar owns secrets, model network requests, repository indexing, checkpoints, MCP processes, and native operations.
- The webview can send only its small message schema. It cannot call arbitrary sidecar methods or choose a filesystem root.

## Trust rules

1. Workspace roots come from the VS Code workspace API, never webview input.
2. File context is included only for trusted local workspaces and is labeled as untrusted model data.
3. Provider endpoint and credential-profile settings are machine-scoped; secrets stay in the operating-system credential vault.
4. Remote providers require HTTPS. Local-only mode accepts loopback HTTP endpoints.
5. Sidecar startup is generation-guarded, handshake-versioned, bounded, and terminated on failure or extension disposal.
6. Write, terminal, Git, checkpoint restore, extension install, and MCP execution methods must remain behind typed commands with review or approval gates. Native AI writes are re-read, hash-guarded, explicitly approved, and checkpointed.

## Remaining migration work

- Stream model responses and persist native chat history.
- Add VS Code diff-editor review before applying AI writes or restoring checkpoints.
- Add explicitly approved task/test tools and report real exit status in the activity trace.
- Add MCP configuration and per-server permission UI.
- Package signed platform builds with update metadata, an SBOM, and reproducibility checks.

See [CODE_OSS.md](CODE_OSS.md) for the pinned workbench build flow.

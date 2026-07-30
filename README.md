# OpenForge IDE

OpenForge is an original, local-first AI coding workbench inspired by modern AI IDE workflows. Its primary desktop shell uses **Electron**, with a **Rust sidecar**, **React**, **Monaco Editor**, and **xterm.js**. It does not require an OpenForge account or hosted backend.

> This repository is an independent implementation. It is not affiliated with or endorsed by Cursor, Microsoft, OpenAI, Anthropic, Google, Ollama, or LM Studio.

## Included in this source release

- Responsive desktop workbench with activity bar, explorer, search, source control, editor tabs, bottom panel, status bar, command palette, settings, and AI side panel.
- Monaco editor with multi-file tabs, dirty state, save shortcuts, language detection, minimap, sticky scroll, bracket guides, and responsive layout.
- Native Rust commands for guarded workspace browsing, UTF-8 file reads, atomic writes, ignore-aware text search, Git status, and Git diff.
- Sandboxed Electron renderer with a narrow context-isolated preload API.
- Newline-delimited JSON-RPC bridge to a headless Rust sidecar.
- Native PTY terminal using `portable-pty`, streamed to xterm.js through sidecar events.
- Git status, branches, checkout, stage, commit, pull, and push through Rust.
- GitHub pull request, issue, and Actions views using a credential-vault token.
- OpenAI-compatible local/custom model support through the Rust core.
- OS credential-vault storage for API keys through the Rust `keyring` crate.
- Ollama-compatible default endpoint: `http://127.0.0.1:11434/v1`.
- Browser demo fallback with a built-in mock workspace and mock AI response.
- Responsive breakpoints, GitHub CI, security policy, architecture notes, and dual-license files.

## Run the browser preview

```bash
npm install
npm run dev
```

The browser preview uses mock native services but renders the full responsive workbench.

## Run the desktop app

Prerequisites:

- Node.js 20+
- Rust stable
- A working Rust toolchain

```bash
npm install
npm run electron:dev
```

`electron:dev` builds the Rust sidecar, compiles the secure Electron main/preload processes, and starts the renderer.

## Connect a local model

### Ollama

Start Ollama and install a coding model of your choice, then open **Settings → AI provider**:

```text
Base URL: http://127.0.0.1:11434/v1
Model:    your-installed-model-name
API key:  leave blank
```

### LM Studio

Start the local server and use its OpenAI-compatible base URL, commonly:

```text
http://127.0.0.1:1234/v1
```

### Custom API

Enter any OpenAI-compatible `/v1` base URL, model name, and optional key. The key is saved in the operating system credential vault. Model requests originate in Rust rather than the webview.

## Current implementation boundary

This repository is a substantial vertical slice, not a claim of complete VS Code or Cursor parity. The following production-scale systems are intentionally represented by interfaces and architecture, but need continued engineering:

- Full LSP client and managed language-server catalogue
- DAP debugging
- Multi-file structured agent tool loop and patch checkpoint engine
- Tree-sitter and embedding index
- MCP transport and permission UI
- Extension host and Open VSX compatibility
- Streaming provider adapters and provider-specific tool protocols
- Signed installers, updater channels, SBOM, notarization, and reproducible releases

See [ARCHITECTURE.md](ARCHITECTURE.md) for the implementation roadmap.

## Security model

- Workspace file paths are canonicalized and checked against the trusted root.
- Writes use a temporary sibling file before replacement.
- Search honors Git ignore rules.
- API keys are stored outside the frontend.
- The frontend receives only the narrow preload API; it has no direct Node access.
- Shell access is exposed through a PTY manager and should be approval-gated before enabling autonomous agent commands.

## License

Dual-licensed under either:

- Apache License, Version 2.0
- MIT License

at your option.

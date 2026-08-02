# OpenForge IDE

OpenForge is an original, local-first AI coding workbench built on pinned **Code-OSS**, with a bundled OpenForge extension and **Rust sidecar**. Code-OSS supplies the proven editor workbench; the sidecar keeps model requests, credentials, indexing, and trusted native operations outside webviews. It does not require an OpenForge account or hosted backend.

> This repository is an independent implementation. It is not affiliated with or endorsed by Cursor, Microsoft, OpenAI, Anthropic, Google, Ollama, or LM Studio.

## Code-OSS workbench

- Native Code-OSS editor groups, split layouts, terminal, Git, debugging, tasks, settings, keyboard commands, themes, and Open VSX extensions.
- Scrollable single-row editor tabs with keyboard navigation and `workbench.editor.wrapTabs: false` by default.
- A bundled OpenForge secondary-sidebar view with Ask, Edit, Agent, and Plan modes, observable activity steps, iterative workspace search/read/reference tools, provider/model commands, MCP discovery, and checkpointed edits.
- Language-aware editor context menus for definition/reference/refactor actions from Code-OSS plus **Add Symbol**, **Add Selection**, **Explain**, **Fix**, and **Refactor with OpenForge** actions.
- A classic menu bar, top activity strip, independently toggleable and resizable primary/secondary sidebars, and terminal groups/tabs shown beside the terminal.
- A typed extension-host bridge to a lifecycle-managed Rust sidecar; no raw native RPC is exposed to the webview.
- OS credential-vault storage, local-only endpoint enforcement, workspace-trust checks, and active-folder routing for multi-root workspaces.

See [CODE_OSS.md](CODE_OSS.md) for Windows prerequisites and build commands.

`npm start` launches the native Code-OSS workbench. Use `Ctrl+B` for the primary sidebar, `Ctrl+Alt+B` for the OpenForge secondary sidebar, `Ctrl+J` for the panel, and `F5` for Code-OSS's context-sensitive debugger.

## Legacy workbench preview

## Run the browser preview

```bash
npm install
npm run dev
```

The browser preview uses mock native services and local Monaco workers. It remains available while the remaining OpenForge AI workflows move into the native Code-OSS extension.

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

Code-OSS provides the open-source VS Code workbench feature set, but OpenForge does not claim Microsoft-proprietary VS Code services or exact Cursor parity. The native AI agent inventories and indexes the safe text workspace, iteratively reads relevant implementations and language-service references, then requires modal approval before checkpointed writes. Native diff preview/restore UI, persistent cross-session chat history, streaming responses, test-command tools, signed installers, updater channels, an SBOM, notarization, and reproducible releases remain release work.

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

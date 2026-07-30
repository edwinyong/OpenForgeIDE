# OpenForge Electron + Rust IDE design

## Goal

Build a Cursor-class desktop coding workbench without copying proprietary code or branding. Electron owns the desktop shell and React renderer; the existing Rust implementation remains the trusted core for workspace access, Git, terminals, providers, indexing, patches, MCP configuration, and secrets.

## Architecture

The sandboxed React renderer calls a narrow API exposed by an Electron preload script. Electron main forwards typed requests to a Rust sidecar using newline-delimited JSON-RPC over standard input and output. Long-running Rust services publish notifications over the same channel. Browser development retains the mock workspace fallback.

Secrets stay in the operating-system credential vault. All workspace paths continue to be canonicalized and checked in Rust. Electron never gives the renderer direct Node, filesystem, process, or credential access.

## Workbench

The application uses a compact editor-first layout: custom title bar and command center, activity rail, contextual sidebar, Monaco editor groups, terminal/problems/output panel, AI panel, status bar, and a searchable command palette. Settings use a full workbench overlay with categories for general behavior, editor, AI providers, models, MCP, agent permissions, GitHub, and security.

## Git and GitHub

The first production slice supports status, diff, stage, commit, branch selection, pull, and push through Rust. GitHub settings store a personal access token in the credential vault. Repository, pull-request, issue, review, and Actions views build on a Rust GitHub adapter so credentials and API calls never enter renderer code.

## AI and MCP

AI supports OpenAI-compatible providers first, including local Ollama and LM Studio endpoints. Provider profiles select base URL, model, secret, temperature, context limit, and local-only policy. Ask, Edit, Agent, and Plan share a conversation surface but have distinct permissions. File writes and commands require review by default.

MCP server configuration is workspace-scoped. Users can add stdio servers, edit commands and arguments, enable or disable them, and review permissions. Transport startup and tool invocation remain Rust responsibilities.

## Delivery order

1. Electron shell, secure preload API, and Rust sidecar transport.
2. Existing editor, workspace, terminal, search, Git, provider, and MCP features on the new bridge.
3. Complete Git UI and GitHub authentication/workflow surfaces.
4. Streaming AI, structured edit review, agent approvals, and checkpoints.
5. MCP sessions, diagnostics/LSP, debugging, extensions, packaging, signing, and updates.

## Error handling and verification

Every IPC request returns either a result or a structured error. Sidecar exits reject pending requests and surface a restart action. Terminal and process output are notifications. Verification includes TypeScript builds, Rust checks, browser fallback smoke testing, and an Electron launch smoke test.


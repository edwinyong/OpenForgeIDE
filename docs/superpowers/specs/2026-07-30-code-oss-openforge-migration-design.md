# OpenForge Code-OSS Migration Design

## Objective

Replace the custom React/Monaco workbench with a branded Code-OSS desktop distribution so OpenForge inherits the real VS Code workbench, extension host, command system, editor groups, debugger UI, tasks, terminals, source control, remote explorer framework, settings, keybindings, accessibility, and activity-bar customization. Preserve the existing Rust sidecar as the trusted implementation for OpenForge AI, MCP, credentials, indexing, patches, GitHub operations, and other native services.

The result will closely match the interaction density and layout of VS Code and Cursor while using OpenForge branding and only code and assets that can legally be redistributed. Cursor proprietary source, assets, services, and branding will not be copied.

## Why Code-OSS

Recreating VS Code subsystem-by-subsystem in the current React shell would duplicate years of work and remain incompatible with the extension host and Debug Adapter Protocol ecosystem. Code-OSS is the MIT-licensed upstream source of the VS Code workbench. Its native contribution system already owns the activity-bar menu shown in the reference, including Explorer, Search, Run and Debug, Extensions, Source Control, Remote Explorer contributions, keyboard shortcuts, visibility, ordering, and pinning.

The Microsoft Visual Studio Marketplace is not available to unbranded Code-OSS distributions. OpenForge will use Open VSX as its default extension gallery and retain Install from VSIX. Extensions that are proprietary, depend on Microsoft-only services, or require proposed APIs will not be represented as universally compatible.

## Repository Layout

The existing repository remains the OpenForge product repository.

- `vendor/code-oss/`: a pinned upstream Code-OSS source checkout.
- `product/`: OpenForge product metadata, branding, quality, gallery configuration, and build overlays.
- `extensions/openforge/`: bundled TypeScript extension that exposes OpenForge AI, MCP, TODOs, GitHub, and Rust-backed commands in the Code-OSS workbench.
- `src-tauri/`: the existing Rust library and `openforge-sidecar` executable.
- `legacy-workbench/`: temporary location for the current React shell during migration; removed after the parity gate.
- `scripts/`: deterministic bootstrap, upstream-sync, development, test, and packaging commands.

Because the current Windows path contains spaces and upstream documents that Code-OSS builds can fail in such paths, development scripts will expose the repository through a temporary drive mapping before invoking upstream build tools. The mapping changes the build-visible path, not the location of user files.

## Product and Workbench

OpenForge will override upstream `product.json` and branding assets without patching Microsoft trademarks into the distribution. The initial workbench preserves the native Code-OSS layout and commands instead of recreating them:

- Explorer — `Ctrl+Shift+E`
- Search — `Ctrl+Shift+F`
- Run and Debug — `Ctrl+Shift+D`
- Extensions — `Ctrl+Shift+X`
- Source Control — `Ctrl+Shift+G`
- Remote Explorer — contributed when a compatible remote resolver is installed
- TODOs — contributed by the bundled OpenForge extension

Users can show, hide, reorder, and pin these entries through the native activity-bar context menu. Native title-bar minimize, maximize/restore, close, menus, command center, split editors, panels, notifications, settings, and keybinding resolution replace the custom equivalents.

## Debugging, Tasks, and Languages

OpenForge uses the Code-OSS debugger service and Debug Adapter Protocol implementation. The Run and Debug view reads `.vscode/launch.json`, displays configurations, breakpoints, variables, watch expressions, call stacks, and debug console output. Debug adapter extensions supply language-specific execution. Tasks use `.vscode/tasks.json` and the native terminal task system.

The distribution bundles only redistributable built-in language support from Code-OSS. Other language servers and debug adapters are installed from Open VSX or VSIX packages. OpenForge does not simulate debugging when no adapter is installed; it displays the native install/configuration guidance.

## Rust Integration

The bundled OpenForge extension starts `openforge-sidecar` as a child process using the existing newline-delimited JSON request protocol. A single extension-host service owns process lifetime, request IDs, pending promises, notifications, restart behavior, and log output.

The existing Rust path containment, credential vault, GitHub, model-provider, MCP registry, indexing, patch/checkpoint, extension-download, and terminal code remains available. Code-OSS native services supersede Rust functions only where Code-OSS already provides the complete capability, such as file editing, standard terminal sessions, source control UI, tasks, and DAP orchestration. Rust security boundaries remain mandatory for secrets and OpenForge agent writes.

The renderer and webviews never receive Node access, credential values, or unrestricted filesystem/process access. They call registered extension commands, which call the sidecar service.

## OpenForge Contributions

The bundled extension contributes:

- an OpenForge AI view and commands for Ask, Edit, Agent, and Plan;
- provider/model/API-key settings backed by the Rust credential vault;
- MCP server configuration, community registry discovery, start/stop state, tools, resources, prompts, and logs;
- GitHub authentication and repository workflow commands;
- TODOs activity container with grouped TODO/FIXME/HACK/NOTE results and file navigation;
- commands for index rebuild, semantic search, patch review, checkpoints, and sidecar diagnostics;
- status-bar health state and an output channel for Rust logs.

Workspace-changing agent actions continue to require the configured approval policy. The extension uses native VS Code diff editors, progress notifications, quick picks, input boxes, tree views, webview views, and commands so its UI behaves like the rest of the workbench.

## Remote Development

Code-OSS provides the remote authority and Remote Explorer framework, but a resolver extension provides an actual transport. OpenForge will support compatible open-source SSH, container, WSL, or tunnel resolver extensions published to Open VSX or installed from VSIX. Microsoft-proprietary Remote Development extensions are not bundled or promised to work in an unbranded distribution.

The Rust sidecar runs locally in the first migration release. Remote sidecar deployment is a later compatibility phase because it changes trust, binary distribution, and path semantics.

## Migration Phases

### Phase 1 — Reproducible Code-OSS shell

Pin an upstream commit, add bootstrap/build scripts, apply OpenForge product metadata, configure Open VSX, build on Windows, and launch a branded development instance. Verify the native activity-bar menu, Run and Debug view, extension host, terminal, source control, settings, and window controls.

### Phase 2 — Rust bridge extension

Bundle `openforge-sidecar`, add the extension-host bridge, expose health/restart/log commands, and connect credential, provider/model, MCP registry/configuration, GitHub, indexing, and checkpoint operations.

### Phase 3 — Cursor-class AI workflow

Add the AI view, streaming chat, context attachments, native diff review, approval prompts, agent command execution, checkpoints, and model/MCP settings. Preserve local-provider support.

### Phase 4 — Distribution parity

Add OpenForge TODOs, recommended debugger/language/remote extensions, update flow, crash recovery, profiles/settings sync policy, packaging, signing configuration, and migration of existing OpenForge user settings. Remove the legacy React workbench only after the parity checklist passes.

## State and Compatibility

User data lives under the OpenForge application-data directory selected by Code-OSS product configuration. Extensions are user-scoped and available without an open workspace. Existing provider profiles and secrets are migrated once; secrets remain in the operating-system vault. Existing `.vscode` workspace settings, tasks, launch configurations, snippets, and extension recommendations work natively.

The current OpenForge extension installation format is treated as VSIX-compatible input. Existing extracted extensions are re-indexed or reinstalled into the Code-OSS extension directory rather than loaded by the legacy React shell.

## Failure Handling

- A missing or crashed sidecar does not prevent the editor from opening; OpenForge views show a restart action and the error is written to an output channel.
- Build bootstrap validates Git, Node, npm, Python, C++ build tools, Rust, disk space, and the pinned upstream revision before downloading or compiling.
- Unsupported extensions remain uninstallable and surface the native activation error; OpenForge does not bypass extension signatures, proposed-API restrictions, or marketplace terms.
- Failed data migration leaves the original settings untouched and records a diagnostic log.

## Verification and Acceptance

Phase 1 is accepted when a clean Windows checkout can bootstrap and launch OpenForge and the reference activity items, shortcuts, pinning, Run and Debug view, terminal, Git, settings, extension installation, and window controls work through native Code-OSS behavior.

Phase 2 is accepted when sidecar start/restart, secure secret status, model listing, MCP registry query, GitHub query, indexing, and checkpoint commands pass integration tests inside the extension host.

Phase 3 is accepted when AI responses stream, attachments reach the selected model, edits open as native diffs, approvals gate writes and commands, and a checkpoint can be restored after an agent edit.

Automated checks include upstream TypeScript compilation, bundled-extension tests, Rust tests, sidecar protocol tests, Code-OSS smoke tests, and a packaged-app launch test. Manual release checks cover large workspace startup, debugger launch/stop/restart, extension activation, remote resolver discovery, keyboard accessibility, and settings migration.

## Explicit Boundaries

- “1:1” means Code-OSS-native behavior and a close Cursor-style OpenForge experience, not copied Cursor code, branding, hosted services, or private model orchestration.
- Open VSX and VSIX are supported; the Microsoft Marketplace is not configured as the default gallery for the fork.
- Remote execution requires a compatible resolver extension.
- Full parity is delivered through the four migration phases; the current custom shell remains runnable until the replacement passes its acceptance gate.

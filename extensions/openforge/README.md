# OpenForge extension

This bundled extension is the Code-OSS integration boundary for OpenForge AI and trusted Rust services. Code-OSS owns standard editor, terminal, Git, task, debug, settings, and extension behavior; this extension owns only OpenForge-specific commands and UI.

Build it from the repository root:

```powershell
npm.cmd run openforge-extension:compile
```

The Code-OSS preparation script copies the compiled extension and the matching `openforge-sidecar` binary into the pinned upstream workbench.

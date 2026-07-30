# Global extension Marketplace design

## Goal

Make extensions application-global and usable before a workspace is opened. The Extensions sidebar should feel like an IDE Marketplace, not a workspace configuration screen.

## Storage and security

Rust resolves one operating-system user-data directory and stores extracted extensions below `OpenForge/extensions`. Windows uses `%LOCALAPPDATA%`, macOS uses `~/Library/Application Support`, and Linux uses `$XDG_DATA_HOME` or `~/.local/share`. Renderer code never supplies or controls this path.

Extension identifiers remain validated. Rust resolves the native OS/architecture package first and falls back to a universal VSIX; the renderer cannot supply a download URL. Downloads remain restricted to HTTPS packages hosted by Open VSX, archives retain size and entry-count limits, and ZIP paths are checked before extraction.

## User experience

The Extensions sidebar has Discover and Installed views. Discover loads popular Open VSX extensions even when the search field is empty, search is debounced, and every card reports install, update, installed, or busy state. Installed extensions can be removed directly. Marketplace operations do not depend on an open folder.

Empty workspace surfaces provide an explicit Open Folder action. Workspace-specific areas such as Git and code search continue to wait for a folder, while global settings, AI configuration, and extensions stay available.

## Data flow and verification

React invokes rootless extension commands through the shared bridge. Both Tauri and the Electron Rust sidecar call the same Rust implementation. Verification covers TypeScript, both Rust targets, production bundling, and direct command calls with no workspace parameter.

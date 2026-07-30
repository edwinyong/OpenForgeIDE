# Lazy Workspace Loading

## Problem

Opening a workspace recursively scanned and serialized every visible directory up to eight levels deep. Large repositories therefore blocked the Rust command, produced a very large IPC response, and then forced React to render the entire tree at once.

## Design

- `open_workspace` validates the root and returns only its immediate children.
- Child directories are represented with `children: null` until the user expands them.
- `list_directory` validates that the requested directory remains inside the workspace and returns one level of children.
- Filesystem enumeration runs through Tokio's blocking pool so it cannot stall the async native command loop.
- Directory entries are capped and common generated dependency/output folders are hidden.
- Symbolic links are shown as leaf items and are never followed during tree enumeration.
- The Explorer requests children once on first expansion and displays an inline loading indicator.

This keeps initial work proportional to one directory instead of the size of the repository while preserving normal Explorer navigation.

# Security Policy

## Reporting

Do not open a public issue for a suspected vulnerability. Use GitHub private vulnerability reporting after enabling it for the repository, or contact the maintainers through the security address published by the project owner.

## Trust boundaries

The webview is untrusted relative to the Rust core. Filesystem, terminal, credential, Git, provider, extension, and MCP access must pass through narrowly scoped commands and explicit permissions.

## Required safeguards before autonomous agent release

- Per-workspace trust state
- Structured tool-call validation
- Write and delete review
- Shell command review
- Network-host allowlist
- Symlink-escape tests
- Patch hash preconditions
- Atomic multi-file checkpoints
- Secret redaction
- Maximum turns, files, bytes, duration, and output limits

# Provider profiles and community MCP design

## Goal

Let users save and switch complete model configurations, securely manage a separate API key for each provider profile, and discover community MCP servers without copying commands from a website.

## Provider profiles

Each profile is keyed by its provider ID and stores the base URL, selected model, local-only policy, temperature, and token limit in renderer preferences. API keys never enter persistent renderer storage: Rust saves, checks, and removes them through the operating-system credential vault. Saving a profile and testing its endpoint are separate actions so offline or temporarily unavailable providers can still be configured.

The Models & API page lists saved profiles, supports loading and deleting them, reports whether the active profile has a vault key, and offers explicit Save provider and Test connection actions.

## Community MCP

Rust queries the official MCP Registry `v0.1` API with latest-version filtering. It maps supported stdio npm packages to `npx` and stdio Python packages to `uvx` using fixed registry-provided arguments. Renderer code receives a normalized catalog entry rather than constructing executable commands.

Community entries are never enabled immediately. Adding one copies a disabled server into the current workspace configuration for review. Entries with required arguments or environment variables are marked as requiring setup. Unsupported transports or package registries remain visible but cannot be added automatically.

## Security and verification

Secret identifiers, provider inputs, registry URLs, package identifiers, and command arguments are validated in Rust. Community servers retain the existing approval boundary and must be explicitly enabled and saved. Verification covers mapping tests, TypeScript, both Rust targets, an official Registry request, and the production frontend build.

# OpenForge Code-OSS workbench

OpenForge is migrating its desktop workbench to the MIT-licensed Code-OSS source while retaining the Rust sidecar for AI, MCP, secrets, GitHub, indexing, and agent operations.

## Windows bootstrap

```powershell
npm run codeoss:preflight
npm run codeoss:bootstrap
npm run codeoss:build
npm run codeoss:smoke
npm run codeoss:dev
```

The bootstrap pins the upstream version from `product/code-oss.version.json`, installs the exact Node version from Code-OSS `.nvmrc` into the repository when necessary, applies OpenForge product metadata, configures Open VSX, installs dependencies, and maps the repository to a temporary drive letter while building because the current path contains spaces. It does not replace the machine-wide Node installation.

On this Windows host the bootstrap uses Visual Studio 2026 through Code-OSS's `vs2022_install` compatibility variable. The matching MSVC 14.51 x64/x86 Spectre libraries are required for native Electron modules. The upstream development-only Copilot extension is excluded from the source build; OpenForge AI is supplied by the retained Rust sidecar and the bundled OpenForge extension in the next migration phase.

`codeoss:smoke` starts the compiled CLI and prints its version without opening a workspace. `codeoss:dev` removes an inherited `ELECTRON_RUN_AS_NODE` flag before launching the desktop runtime, which is required when OpenForge is started from another Electron-based development environment.

If HTTPS is inspected by an organization, obtain its CA certificate from the administrator and pass it explicitly without disabling TLS validation:

```powershell
$env:OPENFORGE_CA_FILE = "C:\path\to\organization-ca.pem"
npm run codeoss:bootstrap
```

The CA is scoped to the bootstrap process through `GIT_SSL_CAINFO` and `NODE_EXTRA_CA_CERTS`; the script does not modify machine trust settings.

The existing React/Electron workbench remains available through `npm run electron:dev` until the Code-OSS parity gates in the migration design pass.

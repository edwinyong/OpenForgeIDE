# OpenForge Code-OSS workbench

OpenForge is migrating its desktop workbench to the MIT-licensed Code-OSS source while retaining the Rust sidecar for AI, MCP, secrets, GitHub, indexing, and agent operations.

## Windows bootstrap

```powershell
npm run codeoss:preflight
npm run codeoss:bootstrap
npm run codeoss:prepare
npm run codeoss:build
npm run codeoss:smoke
npm run codeoss:debuggers
npm run codeoss:essentials
npm run codeoss:dev
```

The bootstrap pins the upstream version from `product/code-oss.version.json`, installs the exact Node version from Code-OSS `.nvmrc` into the repository when necessary, builds and bundles the OpenForge extension and Rust sidecar, applies OpenForge product metadata, configures Open VSX, installs dependencies, and maps paths with spaces to a temporary drive letter while building. It does not replace the machine-wide Node installation.

On Windows, install Visual Studio 2022 with Desktop development with C++ and the x64/x86 Spectre-mitigated libraries matching the selected MSVC v143 toolset. Native Electron modules intentionally fail instead of silently disabling Spectre mitigations when those libraries are absent. The upstream development-only Copilot extension is excluded; OpenForge AI is supplied by the bundled `openforge.openforge` extension and Rust sidecar.

Run `codeoss:prepare` after changing the OpenForge extension or sidecar. It compiles a clean extension output, builds the exact debug sidecar profile, and copies both into the pinned Code-OSS source tree.

`codeoss:smoke` starts the compiled CLI directly and prints its version without opening a workspace; it fails when bootstrap artifacts are incomplete. `codeoss:dev` removes an inherited `ELECTRON_RUN_AS_NODE` flag before launching the desktop runtime, which is required when OpenForge is started from another Electron-based development environment.

`codeoss:debuggers` installs Python/debugpy and CodeLLDB; JavaScript, TypeScript, Node, and browser debugging are already built in. `codeoss:essentials` installs the Open VSX views shown in the target workbench: GitLens, GitHub Pull Requests, and the last standalone Docker/Containers extension (`1.29.6`). These are optional user extensions, not forks of their code.

OpenForge defaults to the classic File/Edit/Selection/View/Go/Run/Terminal/Help menu, top Activity Bar, visible secondary AI sidebar, and an always-visible terminal tab list. Code-OSS retains the native drag sashes, view movement, terminal split/group commands, and context-sensitive `F5` debug behavior.

If HTTPS is inspected by an organization, obtain its CA certificate from the administrator and pass it explicitly without disabling TLS validation:

```powershell
$env:OPENFORGE_CA_FILE = "C:\path\to\organization-ca.pem"
npm run codeoss:bootstrap
```

The CA is scoped to the bootstrap process through `GIT_SSL_CAINFO` and `NODE_EXTRA_CA_CERTS`; the script does not modify machine trust settings.

The existing React/Electron workbench remains available through `npm run electron:dev` until the Code-OSS parity gates in the migration design pass.

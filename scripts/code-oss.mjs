import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statfsSync, writeFileSync, copyFileSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const actions = new Set(["Preflight", "Bootstrap", "Configure", "Build", "Smoke", "Debuggers", "ListExtensions", "Dev"]);
const action = process.argv[2] ?? "Preflight";
if (!actions.has(action)) throw new Error(`Unknown action: ${action}`);
const caIndex = process.argv.indexOf("--ca");
const caFile = caIndex >= 0 ? resolve(process.argv[caIndex + 1]) : process.env.OPENFORGE_CA_FILE;
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourceRoot = join(repoRoot, "vendor", "code-oss");
const environment = { ...process.env };
const userDataRoot = join(environment.APPDATA ?? join(environment.USERPROFILE ?? repoRoot, "AppData", "Roaming"), "OpenForge");
const extensionsRoot = join(userDataRoot, "extensions");
const npmCli = environment.OPENFORGE_NPM_CLI ?? environment.npm_execpath ?? join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
environment.OPENFORGE_NPM_CLI = npmCli;
if (process.platform === "win32" && !environment.vs2022_install) {
  const visualStudio2026 = join(environment.ProgramFiles ?? "C:\\Program Files", "Microsoft Visual Studio", "18", "Community");
  if (existsSync(visualStudio2026)) environment.vs2022_install = visualStudio2026;
}
if (caFile) {
  if (!existsSync(caFile)) throw new Error(`CA certificate does not exist: ${caFile}`);
  environment.GIT_SSL_CAINFO = caFile;
  environment.NODE_EXTRA_CA_CERTS = caFile;
}

function run(file, args = [], cwd = repoRoot, capture = false) {
  return execFileSync(file, args, { cwd, env: environment, encoding: "utf8", stdio: capture ? "pipe" : "inherit" });
}

function runNpm(args, cwd = repoRoot) { return run(process.execPath, [npmCli, ...args], cwd); }

function preflight() {
  const nodeVersion = process.version.slice(1);
  const gitVersion = run("git", ["--version"], repoRoot, true).trim();
  const disk = statfsSync(repoRoot);
  const freeGB = Math.round(Number(disk.bavail * disk.bsize) / 1024 ** 3 * 10) / 10;
  console.log("OpenForge Code-OSS preflight");
  console.log(`  Node: ${nodeVersion}`);
  console.log(`  Git:  ${gitVersion}`);
  if (repoRoot.includes(" ")) console.log("  Build path mapping: required (handled automatically)");
  console.log(`  Free: ${freeGB} GB`);
  if (freeGB < 12) throw new Error("At least 12 GB of free disk space is required");
}

function initializeSource() {
  if (existsSync(join(sourceRoot, "package.json"))) return;
  const config = JSON.parse(readFileSync(join(repoRoot, "product", "code-oss.version.json"), "utf8"));
  mkdirSync(dirname(sourceRoot), { recursive: true });
  const clone = ["clone", "--depth", "1", "--branch", config.ref, "--filter=blob:none", config.repository, sourceRoot];
  const args = caFile ? ["-c", "http.sslBackend=openssl", "-c", `http.sslCAInfo=${caFile}`, ...clone] : clone;
  try {
    run("git", args);
  } catch (error) {
    if (!caFile) {
      throw new Error("Code-OSS download failed TLS verification. If this network uses HTTPS inspection, obtain its CA PEM from the administrator, set OPENFORGE_CA_FILE, and retry. TLS verification was not disabled.", { cause: error });
    }
    throw error;
  }
  const commit = run("git", ["-C", sourceRoot, "rev-parse", "HEAD"], repoRoot, true).trim();
  writeFileSync(join(sourceRoot, ".openforge-upstream.json"), `${JSON.stringify({ ...config, commit }, null, 2)}\n`);
}

function ensureNodeVersion() {
  const required = readFileSync(join(sourceRoot, ".nvmrc"), "utf8").trim().replace(/^v/, "");
  const actual = process.version.slice(1);
  if (required === actual) return;
  const toolRoot = join(repoRoot, ".openforge-tools");
  const executable = join(toolRoot, "node_modules", "node", "bin", process.platform === "win32" ? "node.exe" : "node");
  if (!existsSync(executable)) {
    console.log(`Installing repository-local Node ${required} (active system Node is ${actual})...`);
    runNpm(["install", "--prefix", toolRoot, `node@${required}`, "--no-save"]);
  }
  const localVersion = execFileSync(executable, ["--version"], { encoding: "utf8" }).trim().replace(/^v/, "");
  if (localVersion !== required) throw new Error(`Repository-local Node is ${localVersion}; expected ${required}`);
  const childEnvironment = { ...environment, PATH: `${dirname(executable)}${delimiter}${environment.PATH ?? ""}` };
  const arguments_ = [fileURLToPath(import.meta.url), action];
  if (caFile) arguments_.push("--ca", caFile);
  execFileSync(executable, arguments_, { cwd: repoRoot, env: childEnvironment, stdio: "inherit" });
  process.exit(0);
}

function configureProduct() {
  const productPath = join(sourceRoot, "product.json");
  if (!existsSync(productPath)) throw new Error("Code-OSS source is missing; run Bootstrap first");
  const product = JSON.parse(readFileSync(productPath, "utf8"));
  const overlay = JSON.parse(readFileSync(join(repoRoot, "product", "openforge.product.json"), "utf8"));
  for (const property of overlay.removeProperties) delete product[property];
  delete overlay.removeProperties;
  Object.assign(product, overlay);
  writeFileSync(productPath, `${JSON.stringify(product, null, "\t")}\n`);
  const icons = new Map([
    ["src-tauri/icons/icon.ico", "resources/win32/code.ico"],
    ["src-tauri/icons/icon.icns", "resources/darwin/code.icns"],
    ["src-tauri/icons/icon.png", "resources/linux/code.png"]
  ]);
  for (const [source, target] of icons) {
    const destination = join(sourceRoot, target);
    if (existsSync(dirname(destination))) copyFileSync(join(repoRoot, source), destination);
  }
  const directoriesPath = join(sourceRoot, "build", "npm", "dirs.ts");
  const directories = readFileSync(directoriesPath, "utf8").replace(/\r?\n\s*'extensions\/copilot',/, "");
  writeFileSync(directoriesPath, directories);
  const packagePath = join(sourceRoot, "package.json");
  const packageJson = JSON.parse(readFileSync(packagePath, "utf8"));
  packageJson.scripts.compile = "npm run compile-client";
  packageJson.scripts["build-fast"] = "npm-run-all2 -lp transpile-client build-fast-extensions";
  packageJson.scripts.watch = "npm-run-all2 -lp watch-client-transpile watch-client watch-extensions";
  packageJson.scripts["watch-transpile"] = "npm-run-all2 -lp watch-client-transpile watch-extensions";
  writeFileSync(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`);
  console.log("Applied OpenForge product metadata and Open VSX gallery configuration.");
}

function withBuildPath(callback) {
  if (!repoRoot.includes(" ")) return callback(repoRoot);
  const drive = "O:";
  try {
    run("subst.exe", [drive, repoRoot]);
    return callback(`${drive}\\`);
  } finally {
    try { run("subst.exe", [drive, "/D"]); } catch { /* preserve the original build error */ }
  }
}

function extensionCli(root, args) {
  mkdirSync(userDataRoot, { recursive: true });
  mkdirSync(extensionsRoot, { recursive: true });
  const output = run("cmd.exe", ["/d", "/s", "/c", "scripts\\code-cli.bat", "--user-data-dir", userDataRoot, "--extensions-dir", extensionsRoot, ...args], join(root, "vendor", "code-oss"), true);
  process.stdout.write(output);
  if (/Error while installing extensions|not iterable/i.test(output)) throw new Error("Code-OSS extension CLI reported an installation failure");
  return output;
}

preflight();
if (action === "Bootstrap") {
  initializeSource();
  ensureNodeVersion();
  configureProduct();
  withBuildPath((root) => runNpm(["install"], join(root, "vendor", "code-oss")));
} else if (action === "Configure") {
  configureProduct();
} else if (action === "Build") {
  ensureNodeVersion();
  configureProduct();
  withBuildPath((root) => runNpm(["run", "compile"], join(root, "vendor", "code-oss")));
} else if (action === "Smoke") {
  ensureNodeVersion();
  configureProduct();
  withBuildPath((root) => run("cmd.exe", ["/d", "/s", "/c", "scripts\\code-cli.bat", "--version"], join(root, "vendor", "code-oss")));
} else if (action === "Debuggers") {
  ensureNodeVersion();
  configureProduct();
  withBuildPath((root) => {
    extensionCli(root, ["--install-extension", "ms-python.python", "--force"]);
    extensionCli(root, ["--install-extension", "ms-python.debugpy", "--force"]);
    const installed = extensionCli(root, ["--list-extensions", "--show-versions"]);
    for (const id of ["ms-python.python@", "ms-python.debugpy@"]) {
      if (!installed.toLowerCase().includes(id)) throw new Error(`${id.slice(0, -1)} was not installed`);
    }
  });
} else if (action === "ListExtensions") {
  ensureNodeVersion();
  configureProduct();
  withBuildPath((root) => extensionCli(root, ["--list-extensions", "--show-versions"]));
} else if (action === "Dev") {
  ensureNodeVersion();
  configureProduct();
  delete environment.ELECTRON_RUN_AS_NODE;
  environment.NODE_ENV = "development";
  environment.VSCODE_DEV = "1";
  environment.ELECTRON_ENABLE_LOGGING = "1";
  environment.ELECTRON_ENABLE_STACK_DUMPING = "1";
  mkdirSync(userDataRoot, { recursive: true });
  mkdirSync(extensionsRoot, { recursive: true });
  withBuildPath((root) => {
    const cwd = join(root, "vendor", "code-oss");
    run(process.execPath, ["build/lib/preLaunch.ts"], cwd);
    run(join(cwd, ".build", "electron", "OpenForge.exe"), [root, "--user-data-dir", userDataRoot, "--extensions-dir", extensionsRoot, "--disable-extension=vscode.vscode-api-tests"], cwd);
  });
}

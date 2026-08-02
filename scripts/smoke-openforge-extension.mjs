import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const extensionRoot = join(root, "extensions", "openforge");
const require = createRequire(import.meta.url);
const { isSafeContextPath, prepareWorkspaceChanges, runWorkspaceAgent } = require(join(extensionRoot, "out", "workspaceAgent.js"));
const manifest = JSON.parse(readFileSync(join(extensionRoot, "package.json"), "utf8"));
assert.equal(manifest.publisher, "openforge");
assert.equal(manifest.main, "./out/extension.js");
assert.ok(existsSync(join(extensionRoot, manifest.main)), "Compile the OpenForge extension first");
for (const command of ["openforge.chat.new", "openforge.sidecar.restart", "openforge.provider.selectModel"]) {
  assert.ok(manifest.contributes.commands.some((item) => item.command === command), `Missing command: ${command}`);
}
assert.ok(manifest.contributes.viewsContainers.secondarySidebar.some((item) => item.id === "openforge"));
for (const command of ["openforge.chat.addSymbol", "openforge.chat.addSymbolNew", "openforge.chat.addSelection", "openforge.chat.explain", "openforge.chat.fix", "openforge.chat.refactor"]) {
  assert.ok(manifest.contributes.menus["editor/context"].some((item) => item.command === command), `Missing editor context command: ${command}`);
}

const binary = process.platform === "win32" ? "openforge-sidecar.exe" : "openforge-sidecar";
const executable = join(root, "src-tauri", "target", "debug", binary);
assert.ok(existsSync(executable), "Build the debug OpenForge sidecar first");

const child = spawn(executable, [], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
let buffer = "";
let nextId = 1;
const pending = new Map();
child.stderr.on("data", (data) => process.stderr.write(data));
child.stdout.on("data", (data) => {
  buffer += data.toString();
  for (;;) {
    const newline = buffer.indexOf("\n");
    if (newline < 0) break;
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    let message;
    try { message = JSON.parse(line); } catch (error) { for (const request of pending.values()) request.reject(error); pending.clear(); continue; }
    const request = pending.get(message.id);
    if (!request) continue;
    clearTimeout(request.timeout);
    pending.delete(message.id);
    if (message.error !== undefined) request.reject(new Error(String(message.error)));
    else request.resolve(message.result);
  }
});
const failPending = (error) => { for (const request of pending.values()) { clearTimeout(request.timeout); request.reject(error); } pending.clear(); };
child.once("error", failPending);
child.once("exit", (code, signal) => failPending(new Error(`OpenForge sidecar exited before replying (${code ?? signal ?? "unknown"})`)));

function request(method, params, timeoutMs = 10_000) {
  const id = nextId++;
  return new Promise((resolveRequest, rejectRequest) => {
    const timeout = setTimeout(() => { pending.delete(id); rejectRequest(new Error(`Timed out waiting for ${method}`)); }, timeoutMs);
    pending.set(id, { resolve: resolveRequest, reject: rejectRequest, timeout });
    child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
  });
}

const workspace = mkdtempSync(join(tmpdir(), "openforge-sidecar-smoke-"));
try {
  mkdirSync(join(workspace, "src"));
  const sourcePath = join(workspace, "src", "main.ts");
  const original = "export const smokeValue = 1;\n";
  writeFileSync(sourcePath, original);
  writeFileSync(join(workspace, ".env"), "OPENFORGE_SECRET=never-index-this\n");
  for (const name of [".netrc", ".git-credentials", "client_secret.json", "credentials.toml", "secrets.toml"]) {
    writeFileSync(join(workspace, name), `never-index-${name}\n`);
    assert.equal(isSafeContextPath(name), false, `${name} must not enter model context`);
  }

  const info = await request("protocol_info", {});
  assert.equal(info.protocolVersion, 1);
  assert.equal(info.product, "OpenForge");
  for (const capability of ["chat", "agent", "workspaceRead", "workspaceEdits", "index", "checkpoints"]) assert.ok(info.capabilities.includes(capability), `Missing sidecar capability ${capability}`);

  const rootEntries = await request("list_directory", { root: workspace, path: workspace });
  assert.ok(rootEntries.some((entry) => entry.relativePath === "src" && entry.isDirectory));
  assert.equal(await request("read_text_file", { root: workspace, path: sourcePath }), original);
  assert.ok((await request("search_workspace", { root: workspace, query: "smokeValue", maxResults: 20 })).some((hit) => hit.relativePath === "src/main.ts"));
  assert.ok((await request("find_files", { root: workspace, query: "main", maxResults: 20 })).some((hit) => hit.relativePath === "src/main.ts"));

  const stats = await request("rebuild_index", { root: workspace }, 30_000);
  assert.ok(stats.files >= 1);
  assert.ok((await request("query_index", { root: workspace, query: "smokeValue", limit: 10 })).some((hit) => hit.relativePath === "src/main.ts"));
  assert.equal((await request("query_index", { root: workspace, query: "never", limit: 10 })).length, 0, "Credential files must not enter model context index");
  assert.ok(!(await request("list_directory", { root: workspace, path: workspace })).some((entry) => entry.name === ".openforge"), "OpenForge metadata must be hidden from model directory traversal");

  let modelStep = 0;
  const agentOptions = { root: workspace, mode: "edit", provider: { providerId: "smoke", baseUrl: "http://127.0.0.1", model: "smoke", localOnly: true, temperature: 0, maxTokens: 256 }, onActivity() {} };
  const agentClient = {
    invoke(method, params, timeoutMs) {
      if (method !== "agent_completion") return request(method, params, timeoutMs);
      modelStep += 1;
      if (modelStep === 1) return Promise.resolve({ role: "assistant", content: null, tool_calls: [{ id: "read-main", function: { name: "read_file", arguments: JSON.stringify({ path: "src/main.ts" }) } }] });
      return Promise.resolve({ role: "assistant", content: null, tool_calls: [{ id: "submit-main", function: { name: "submit_changes", arguments: JSON.stringify({ message: "Update the value", changes: [{ kind: "write", path: "src/main.ts", content: "export const smokeValue = 3;\n" }] }) } }] });
    }
  };
  const envelope = await runWorkspaceAgent(agentClient, { ...agentOptions, prompt: "Update smokeValue" });
  assert.equal(envelope.changes[0].expectedHash, `sha256:${createHash("sha256").update(original).digest("hex")}`);
  writeFileSync(sourcePath, "export const smokeValue = 99;\n");
  await assert.rejects(() => prepareWorkspaceChanges(agentClient, workspace, envelope.changes), /changed since the model read it/);
  await assert.rejects(() => request("apply_workspace_changes", { root: workspace, changes: envelope.changes }), /changed since the model read it/);
  writeFileSync(sourcePath, original);

  let invalidStep = 0;
  const invalidClient = {
    invoke(method, params, timeoutMs) {
      if (method !== "agent_completion") return request(method, params, timeoutMs);
      invalidStep += 1;
      if (invalidStep === 1) return Promise.resolve({ role: "assistant", content: null, tool_calls: [{ id: "read-valid", function: { name: "read_file", arguments: JSON.stringify({ path: "src/main.ts" }) } }] });
      if (invalidStep === 2) return Promise.resolve({ role: "assistant", content: null, tool_calls: [{ id: "submit-mixed", function: { name: "submit_changes", arguments: JSON.stringify({ message: "Mixed changes", changes: [{ kind: "write", path: "src/main.ts", content: "valid\n" }, { kind: "write", path: "../outside.ts", content: "invalid\n" }] }) } }] });
      return Promise.resolve({ role: "assistant", content: "Invalid set rejected." });
    }
  };
  assert.deepEqual((await runWorkspaceAgent(invalidClient, { ...agentOptions, prompt: "Reject partial changes" })).changes, [], "One invalid change must reject the whole set");

  writeFileSync(join(workspace, "src", "large.ts"), "x".repeat(60_000));
  let largeStep = 0;
  const largeClient = {
    invoke(method, params, timeoutMs) {
      if (method !== "agent_completion") return request(method, params, timeoutMs);
      largeStep += 1;
      if (largeStep === 1) return Promise.resolve({ role: "assistant", content: null, tool_calls: [{ id: "read-large", function: { name: "read_file", arguments: JSON.stringify({ path: "src/large.ts" }) } }] });
      if (largeStep === 2) return Promise.resolve({ role: "assistant", content: null, tool_calls: [{ id: "submit-large", function: { name: "submit_changes", arguments: JSON.stringify({ message: "Replace large file", changes: [{ kind: "write", path: "src/large.ts", content: "short\n" }] }) } }] });
      return Promise.resolve({ role: "assistant", content: "Truncated file stayed read-only." });
    }
  };
  assert.deepEqual((await runWorkspaceAgent(largeClient, { ...agentOptions, prompt: "Replace large file" })).changes, [], "Truncated reads must not authorize full-file replacement");

  const nestedChanges = [{ kind: "mkdir", path: "generated" }, { kind: "write", path: "generated/nested.ts", content: "export const nested = true;\n" }];
  const preparedNested = await prepareWorkspaceChanges({ invoke: async () => { throw new Error("new file"); } }, workspace, nestedChanges);
  assert.deepEqual(preparedNested, nestedChanges, "New files inside a proposed directory must pass workspace-agent conflict preparation");
  const nestedApplied = await request("apply_workspace_changes", { root: workspace, changes: preparedNested });
  assert.equal(readFileSync(join(workspace, "generated", "nested.ts"), "utf8"), nestedChanges[1].content);
  await request("restore_checkpoint", { root: workspace, checkpointId: nestedApplied.checkpointId });
  assert.ok(!existsSync(join(workspace, "generated")));

  writeFileSync(join(workspace, "created-during-approval.ts"), "user content\n");
  await assert.rejects(() => request("apply_workspace_changes", { root: workspace, changes: [{ kind: "write", path: "created-during-approval.ts", content: "model content\n" }] }), /requires an expected hash/);
  assert.equal(readFileSync(join(workspace, "created-during-approval.ts"), "utf8"), "user content\n");

  const changed = "export const smokeValue = 2;\n";
  const expectedHash = `sha256:${createHash("sha256").update(original).digest("hex")}`;
  const applied = await request("apply_workspace_changes", { root: workspace, changes: [{ kind: "write", path: "src/main.ts", content: changed, expectedHash }] });
  assert.equal(readFileSync(sourcePath, "utf8"), changed);
  assert.equal(applied.changes.length, 1);
  await request("restore_checkpoint", { root: workspace, checkpointId: applied.checkpointId });
  assert.equal(readFileSync(sourcePath, "utf8"), original);
  process.stdout.write(`OpenForge extension + sidecar protocol ${info.protocolVersion} workspace-agent smoke passed\n`);
} finally {
  child.stdin.end();
  if (!child.killed) child.kill();
  rmSync(workspace, { recursive: true, force: true });
}

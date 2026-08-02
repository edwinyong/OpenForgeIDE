import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

const root = resolve(import.meta.dirname, "..");
const temporary = mkdtempSync(join(tmpdir(), "openforge-agent-smoke-"));
const workspace = join(temporary, "workspace");
mkdirSync(join(workspace, "src"), { recursive: true });
writeFileSync(join(workspace, "src", "main.ts"), "export const value = 1;\n");

const server = createServer((request, response) => {
  let raw = "";
  request.on("data", (chunk) => { raw += chunk; });
  request.on("end", () => {
    const body = JSON.parse(raw);
    const inspected = body.messages.some((message) => message.role === "tool");
    const tool = inspected
      ? { id: "submit", type: "function", function: { name: "submit_changes", arguments: JSON.stringify({ message: "Updated value", changes: [{ kind: "write", path: "src/main.ts", content: "export const value = 2;\n" }] }) } }
      : { id: "read", type: "function", function: { name: "read_file", arguments: JSON.stringify({ path: "src/main.ts" }) } };
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: null, tool_calls: [tool] } }] }));
  });
});
await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
const port = server.address().port;
const binary = join(root, "src-tauri", "target", "debug", process.platform === "win32" ? "openforge-sidecar.exe" : "openforge-sidecar");
const sidecar = spawn(binary, [], { env: { ...process.env, OPENFORGE_DATA_DIR: join(temporary, "data") }, stdio: ["pipe", "pipe", "inherit"] });
const pending = new Map();
let nextId = 1;
createInterface({ input: sidecar.stdout }).on("line", (line) => { const message = JSON.parse(line); pending.get(message.id)?.(message); pending.delete(message.id); });
const rpc = (method, params) => new Promise((resolveRpc, reject) => {
  const id = nextId++;
  pending.set(id, (message) => message.error ? reject(new Error(message.error)) : resolveRpc(message.result));
  sidecar.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
});
const tools = [{ type: "function", function: { name: "read_file", parameters: { type: "object" } } }, { type: "function", function: { name: "submit_changes", parameters: { type: "object" } } }];
const request = { providerId: "smoke", baseUrl: `http://127.0.0.1:${port}/v1`, model: "mock", messages: [{ role: "user", content: "Update the value" }], tools, localOnly: true, temperature: 0, maxTokens: 1000 };
const first = await rpc("agent_completion", { request });
if (first.tool_calls?.[0]?.function?.name !== "read_file") throw new Error("Agent did not request a file read");
const content = await rpc("read_text_file", { root: workspace, path: join(workspace, "src", "main.ts") });
request.messages.push(first, { role: "tool", tool_call_id: "read", content: JSON.stringify({ path: "src/main.ts", content }) });
const second = await rpc("agent_completion", { request });
if (second.tool_calls?.[0]?.function?.name !== "submit_changes") throw new Error("Agent did not submit changes after reading");
const proposal = JSON.parse(second.tool_calls[0].function.arguments);
proposal.changes[0].expectedHash = `sha256:${createHash("sha256").update(content).digest("hex")}`;
const applied = await rpc("apply_workspace_changes", { root: workspace, changes: proposal.changes });
if (readFileSync(join(workspace, "src", "main.ts"), "utf8") !== "export const value = 2;\n") throw new Error("Submitted edit was not applied");
await rpc("restore_checkpoint", { root: workspace, checkpointId: applied.checkpointId });
if (readFileSync(join(workspace, "src", "main.ts"), "utf8") !== "export const value = 1;\n") throw new Error("Checkpoint did not restore the original file");
sidecar.kill(); server.close();
if (temporary.startsWith(resolve(tmpdir()))) rmSync(temporary, { recursive: true, force: true });
console.log("Agent read file -> submitted edit -> applied -> restored: OK");

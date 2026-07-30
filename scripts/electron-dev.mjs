import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error("Run this launcher through npm so its CLI path is available.");
for (const script of ["sidecar:dev", "electron:compile"]) {
  const result = spawnSync(process.execPath, [npmCli, "run", script], { cwd: root, env: process.env, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
const vite = spawn(process.execPath, [npmCli, "run", "dev"], { cwd: root, env: process.env, stdio: "inherit" });
const electronEnvironment = { ...process.env };
delete electronEnvironment.ELECTRON_RUN_AS_NODE;
const executable = join(root, "node_modules", "electron", "dist", readFileSync(join(root, "node_modules", "electron", "path.txt"), "utf8").trim());
const electron = spawn(executable, [root], { cwd: root, env: electronEnvironment, stdio: "inherit" });
const stop = () => { if (!vite.killed) vite.kill(); if (!electron.killed) electron.kill(); };
process.once("SIGINT", stop); process.once("SIGTERM", stop);
electron.once("exit", (code) => { if (!vite.killed) vite.kill(); process.exit(code ?? 0); });
vite.once("exit", (code) => { if (code && !electron.killed) electron.kill(); });

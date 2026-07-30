import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const name = process.platform === "win32" ? "cargo.exe" : "cargo";
const candidates = [process.env.CARGO, process.env.CARGO_HOME && join(process.env.CARGO_HOME, "bin", name), process.env.USERPROFILE && join(process.env.USERPROFILE, ".cargo", "bin", name), name].filter(Boolean);
const cargo = candidates.find((candidate) => candidate === name || existsSync(candidate));
if (!cargo) throw new Error("Cargo was not found. Install Rust or set CARGO to the executable path.");
const result = spawnSync(cargo, process.argv.slice(2), { cwd: process.cwd(), env: process.env, stdio: "inherit" });
if (result.error) throw result.error;
process.exit(result.status ?? 1);

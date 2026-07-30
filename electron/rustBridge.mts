import { ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { EventEmitter } from "node:events";

type RpcResponse = { id?: number; result?: unknown; error?: string; event?: string; payload?: unknown };

export class RustBridge extends EventEmitter {
  private child?: ChildProcessWithoutNullStreams;
  private nextId = 1;
  private pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();

  constructor(private readonly candidates: string[]) { super(); }

  start() {
    if (this.child) return;
    const executable = this.candidates.find(existsSync);
    if (!executable) throw new Error("Rust sidecar not found. Run npm run sidecar:dev first.");
    this.child = spawn(executable, [], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    createInterface({ input: this.child.stdout }).on("line", (line) => this.receive(line));
    this.child.stderr.on("data", (data) => this.emit("log", String(data)));
    this.child.once("exit", () => {
      this.child = undefined;
      for (const request of this.pending.values()) request.reject(new Error("Rust sidecar exited"));
      this.pending.clear();
    });
  }

  invoke(method: string, params: unknown) {
    this.start();
    const id = this.nextId++;
    return new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.child!.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    });
  }

  stop() { this.child?.kill(); this.child = undefined; }

  private receive(line: string) {
    let message: RpcResponse;
    try { message = JSON.parse(line) as RpcResponse; } catch { return; }
    if (message.event) return void this.emit("event", message.event, message.payload);
    if (message.id === undefined) return;
    const request = this.pending.get(message.id);
    if (!request) return;
    this.pending.delete(message.id);
    if (message.error) request.reject(new Error(message.error));
    else request.resolve(message.result);
  }
}

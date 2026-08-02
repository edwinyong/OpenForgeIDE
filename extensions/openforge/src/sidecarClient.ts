import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, promises as fs } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { createInterface } from "node:readline";
import * as vscode from "vscode";
import { parseProtocolInfo, type ProtocolInfo, type SidecarMethod, type SidecarParams, type SidecarResponse, type SidecarResult, type SidecarState } from "./protocol";

const MAX_PENDING_REQUESTS = 128;
const MAX_RESPONSE_CHARACTERS = 4 * 1024 * 1024;

type PendingRequest = {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: NodeJS.Timeout;
};

export class SidecarClient implements vscode.Disposable {
  private child: ChildProcessWithoutNullStreams | undefined;
  private starting: Promise<ProtocolInfo> | undefined;
  private info: ProtocolInfo | undefined;
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly stateEmitter = new vscode.EventEmitter<SidecarState>();
  readonly onDidChangeState = this.stateEmitter.event;
  private currentState: SidecarState = { kind: "stopped" };
  private generation = 0;
  private disposed = false;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly output: vscode.OutputChannel
  ) {}

  get state(): SidecarState { return this.currentState; }

  async start(): Promise<ProtocolInfo> {
    if (this.disposed) throw new Error("OpenForge sidecar client is disposed");
    if (this.child && this.info) return this.info;
    if (this.starting) return this.starting;
    const generation = this.generation;
    this.setState({ kind: "starting" });
    const starting = this.spawnAndHandshake(generation);
    this.starting = starting;
    try {
      return await starting;
    } catch (error) {
      const failure = asError(error);
      if (this.starting === starting && this.currentState.kind === "starting") {
        this.output.appendLine(`[sidecar] ${failure.message}`);
        this.setState({ kind: "error", message: failure.message });
      }
      throw failure;
    } finally {
      if (this.starting === starting) this.starting = undefined;
    }
  }

  async restart(): Promise<ProtocolInfo> {
    this.stop();
    return this.start();
  }

  async invoke<M extends SidecarMethod>(method: M, params: SidecarParams<M>, timeoutMs = 120_000): Promise<SidecarResult<M>> {
    await this.start();
    return this.request(method, params, timeoutMs) as Promise<SidecarResult<M>>;
  }

  stop(): void {
    this.generation += 1;
    const child = this.child;
    this.child = undefined;
    this.info = undefined;
    this.starting = undefined;
    this.rejectPending(new Error("OpenForge sidecar stopped"));
    child?.kill();
    this.setState({ kind: "stopped" });
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    this.stateEmitter.dispose();
  }

  private async spawnAndHandshake(generation: number): Promise<ProtocolInfo> {
    await fs.mkdir(this.context.globalStorageUri.fsPath, { recursive: true });
    if (this.disposed || generation !== this.generation) throw new Error("OpenForge sidecar startup was cancelled");
    const executable = this.resolveExecutable();
    this.output.appendLine(`[sidecar] starting ${executable}`);
    const child = spawn(executable, [], {
      cwd: this.localWorkspaceRoot() ?? this.context.extensionPath,
      env: { ...process.env, OPENFORGE_DATA_DIR: this.context.globalStorageUri.fsPath },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true
    });
    this.child = child;
    createInterface({ input: child.stdout }).on("line", (line) => this.receive(line));
    child.stderr.on("data", (data: Buffer) => this.output.append(`[sidecar] ${data.toString()}`));
    child.once("error", (error) => this.fail(child, error));
    child.once("exit", (code, signal) => this.fail(child, new Error(`OpenForge sidecar exited (${code ?? signal ?? "unknown"})`)));
    try {
      const info = parseProtocolInfo(await this.request("protocol_info", {}, 10_000));
      if (this.child !== child) throw new Error("OpenForge sidecar stopped during startup");
      this.info = info;
      this.output.appendLine(`[sidecar] ready v${info.version}, protocol ${info.protocolVersion}, pid ${info.pid}`);
      this.setState({ kind: "ready", version: info.version, pid: info.pid });
      return info;
    } catch (error) {
      this.fail(child, asError(error));
      throw error;
    }
  }

  private request(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    const child = this.child;
    if (!child) return Promise.reject(new Error("OpenForge sidecar is not running"));
    if (this.pending.size >= MAX_PENDING_REQUESTS) return Promise.reject(new Error("OpenForge sidecar request limit reached"));
    const id = this.nextId++;
    return new Promise((resolveRequest, rejectRequest) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectRequest(new Error(`OpenForge sidecar timed out while running ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolveRequest, reject: rejectRequest, timer });
      child.stdin.write(`${JSON.stringify({ id, method, params })}\n`, (error) => {
        if (!error) return;
        const pending = this.pending.get(id);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.pending.delete(id);
        pending.reject(error);
      });
    });
  }

  private receive(line: string): void {
    if (line.length > MAX_RESPONSE_CHARACTERS) {
      this.output.appendLine("[sidecar] ignored oversized response");
      return;
    }
    let message: SidecarResponse;
    try {
      message = JSON.parse(line) as SidecarResponse;
    } catch {
      this.output.appendLine("[sidecar] ignored malformed response");
      return;
    }
    if (message.event) {
      this.output.appendLine(`[sidecar:event] ${message.event}`);
      return;
    }
    if (message.id === undefined) {
      if (message.error) this.output.appendLine(`[sidecar] ${formatError(message.error)}`);
      return;
    }
    const pending = this.pending.get(message.id);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending.delete(message.id);
    if (message.error !== undefined) pending.reject(new Error(formatError(message.error)));
    else pending.resolve(message.result);
  }

  private resolveExecutable(): string {
    const configured = vscode.workspace.getConfiguration("openforge").get<string>("sidecar.path", "").trim();
    if (configured && !isAbsolute(configured)) throw new Error("OpenForge sidecar path must be absolute");
    const binary = process.platform === "win32" ? "openforge-sidecar.exe" : "openforge-sidecar";
    const profile = `${process.platform}-${process.arch}`;
    const candidates = [
      configured,
      this.context.asAbsolutePath(`resources/bin/${profile}/${binary}`),
      resolve(this.context.extensionPath, "..", "..", "src-tauri", "target", "debug", binary),
      resolve(this.context.extensionPath, "..", "..", "..", "..", "src-tauri", "target", "debug", binary),
      resolve(this.context.extensionPath, "..", "..", "src-tauri", "target", "release", binary),
      resolve(this.context.extensionPath, "..", "..", "..", "..", "src-tauri", "target", "release", binary)
    ].filter(Boolean);
    const executable = candidates.find(existsSync);
    if (!executable) throw new Error("OpenForge sidecar is missing. Run the Code-OSS prepare step or configure openforge.sidecar.path.");
    return executable;
  }

  private localWorkspaceRoot(): string | undefined {
    if (!vscode.workspace.isTrusted) return undefined;
    const active = vscode.window.activeTextEditor && vscode.workspace.getWorkspaceFolder(vscode.window.activeTextEditor.document.uri);
    if (active?.uri.scheme === "file") return active.uri.fsPath;
    const local = vscode.workspace.workspaceFolders?.filter((folder) => folder.uri.scheme === "file") ?? [];
    return local.length === 1 ? local[0].uri.fsPath : undefined;
  }

  private fail(child: ChildProcessWithoutNullStreams, error: Error): void {
    if (this.child !== child) return;
    this.child = undefined;
    this.info = undefined;
    if (!child.killed) child.kill();
    this.rejectPending(error);
    this.output.appendLine(`[sidecar] ${error.message}`);
    this.setState({ kind: "error", message: error.message });
  }

  private rejectPending(error: Error): void {
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    this.pending.clear();
  }

  private setState(state: SidecarState): void {
    this.currentState = state;
    this.stateEmitter.fire(state);
  }
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

function formatError(value: unknown): string {
  if (typeof value === "string") return value;
  try { return JSON.stringify(value); } catch { return String(value); }
}

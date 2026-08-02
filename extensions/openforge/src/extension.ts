import * as vscode from "vscode";
import { ChatViewProvider, localWorkspaceRoot, providerConfiguration } from "./chatView";
import { registerEditorContextCommands } from "./editorContext";
import type { SidecarState } from "./protocol";
import { SidecarClient } from "./sidecarClient";

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel("OpenForge", { log: true });
  const client = new SidecarClient(context, output);
  const chat = new ChatViewProvider(client, output);
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
  status.command = "openforge.sidecar.status";
  status.name = "OpenForge";
  status.show();
  updateStatus(status, client.state);

  context.subscriptions.push(
    output,
    client,
    chat,
    status,
    client.onDidChangeState((state) => updateStatus(status, state)),
    vscode.window.registerWebviewViewProvider(ChatViewProvider.viewType, chat, { webviewOptions: { retainContextWhenHidden: true } }),
    registerEditorContextCommands(chat),
    vscode.commands.registerCommand("openforge.chat.new", async () => {
      await vscode.commands.executeCommand("openforge.chat.focus");
      chat.newChat();
    }),
    vscode.commands.registerCommand("openforge.sidecar.status", async () => {
      try {
        const info = await client.start();
        void vscode.window.showInformationMessage(`OpenForge sidecar ${info.version} is ready (pid ${info.pid}).`);
      } catch (error) {
        const choice = await vscode.window.showErrorMessage(messageOf(error), "Show logs", "Open settings");
        if (choice === "Show logs") output.show();
        if (choice === "Open settings") void vscode.commands.executeCommand("workbench.action.openSettings", "@ext:openforge.openforge");
      }
    }),
    vscode.commands.registerCommand("openforge.sidecar.restart", async () => {
      try {
        await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "Restarting OpenForge sidecar" }, () => client.restart());
      } catch (error) {
        void vscode.window.showErrorMessage(messageOf(error));
      }
    }),
    vscode.commands.registerCommand("openforge.sidecar.logs", () => output.show()),
    vscode.commands.registerCommand("openforge.provider.setSecret", safeCommand(output, () => setProviderSecret(client))),
    vscode.commands.registerCommand("openforge.provider.clearSecret", safeCommand(output, () => clearProviderSecret(client))),
    vscode.commands.registerCommand("openforge.provider.selectModel", safeCommand(output, () => selectModel(client))),
    vscode.commands.registerCommand("openforge.index.rebuild", safeCommand(output, () => rebuildIndex(client))),
    vscode.commands.registerCommand("openforge.mcp.showServers", safeCommand(output, () => showMcpServers(client))),
    vscode.commands.registerCommand("openforge.checkpoints.show", safeCommand(output, () => showCheckpoints(client)))
  );

  void client.start().catch((error) => output.appendLine(`[activation] ${messageOf(error)}`));
}

async function setProviderSecret(client: SidecarClient): Promise<void> {
  const providerId = configuredProviderId();
  const secret = await vscode.window.showInputBox({ title: `API key for ${providerId}`, password: true, ignoreFocusOut: true, prompt: "Stored in the operating-system credential vault." });
  if (secret === undefined) return;
  if (!secret.trim()) return void vscode.window.showErrorMessage("API key cannot be empty.");
  await client.invoke("save_provider_secret", { providerId, secret });
  void vscode.window.showInformationMessage(`Saved the ${providerId} API key.`);
}

async function clearProviderSecret(client: SidecarClient): Promise<void> {
  const providerId = configuredProviderId();
  const choice = await vscode.window.showWarningMessage(`Clear the saved API key for ${providerId}?`, { modal: true }, "Clear key");
  if (choice !== "Clear key") return;
  await client.invoke("delete_provider_secret", { providerId });
  void vscode.window.showInformationMessage(`Cleared the ${providerId} API key.`);
}

async function selectModel(client: SidecarClient): Promise<void> {
  const provider = providerConfiguration();
  const models = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: "Loading OpenForge models" }, () => client.invoke("list_models", { providerId: provider.providerId, baseUrl: provider.baseUrl }));
  const selected = await vscode.window.showQuickPick(models, { title: "Select OpenForge model", placeHolder: provider.model, matchOnDescription: true });
  if (!selected) return;
  await vscode.workspace.getConfiguration("openforge.provider").update("model", selected, vscode.ConfigurationTarget.Global);
}

async function rebuildIndex(client: SidecarClient): Promise<void> {
  const root = await trustedWorkspaceRoot();
  if (!root) return;
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "Rebuilding OpenForge workspace index", cancellable: false }, () => client.invoke("rebuild_index", { root }, 10 * 60_000));
  void vscode.window.showInformationMessage("OpenForge workspace index rebuilt.");
}

async function showMcpServers(client: SidecarClient): Promise<void> {
  const root = await trustedWorkspaceRoot();
  if (!root) return;
  const servers = await client.invoke("list_mcp_servers", { root });
  if (!servers.length) return void vscode.window.showInformationMessage("No MCP servers are configured for this workspace.");
  await vscode.window.showQuickPick(servers.map((server) => ({ label: server.id, description: server.enabled ? "enabled" : "disabled", detail: [server.command, ...server.args].join(" ") })), { title: "OpenForge MCP servers" });
}

async function showCheckpoints(client: SidecarClient): Promise<void> {
  const root = await trustedWorkspaceRoot();
  if (!root) return;
  const checkpoints = await client.invoke("list_checkpoints", { root });
  if (!checkpoints.length) return void vscode.window.showInformationMessage("No OpenForge checkpoints exist in this workspace.");
  await vscode.window.showQuickPick(checkpoints, { title: "OpenForge checkpoints", placeHolder: "Checkpoint restore will be added with native diff review." });
}

async function trustedWorkspaceRoot(): Promise<string | undefined> {
  if (!vscode.workspace.isTrusted) {
    const choice = await vscode.window.showWarningMessage("Trust this workspace before OpenForge reads or writes workspace data.", "Manage trust");
    if (choice === "Manage trust") void vscode.commands.executeCommand("workbench.trust.manage");
    return undefined;
  }
  const active = localWorkspaceRoot();
  if (active) return active;
  const local = vscode.workspace.workspaceFolders?.filter((folder) => folder.uri.scheme === "file") ?? [];
  if (!local.length) {
    void vscode.window.showErrorMessage("OpenForge currently supports local file workspaces only.");
    return undefined;
  }
  const picked = await vscode.window.showQuickPick(local.map((folder) => ({ label: folder.name, description: folder.uri.fsPath, folder })), { title: "Select an OpenForge workspace folder" });
  return picked?.folder.uri.fsPath;
}

function safeCommand(output: vscode.OutputChannel, action: () => Promise<void> | void): () => Promise<void> {
  return async () => {
    try {
      await action();
    } catch (error) {
      const message = messageOf(error);
      output.appendLine(`[command] ${message}`);
      void vscode.window.showErrorMessage(message);
    }
  };
}

function configuredProviderId(): string {
  const providerId = vscode.workspace.getConfiguration("openforge.provider").get<string>("id", "local-openai-compatible").trim();
  if (!providerId) throw new Error("Configure an OpenForge provider ID first.");
  return providerId;
}

function updateStatus(item: vscode.StatusBarItem, state: SidecarState): void {
  if (state.kind === "ready") {
    item.text = "$(pulse) OpenForge";
    item.tooltip = `Sidecar ${state.version} is ready`;
    item.backgroundColor = undefined;
  } else if (state.kind === "starting") {
    item.text = "$(sync~spin) OpenForge";
    item.tooltip = "Starting OpenForge sidecar";
    item.backgroundColor = undefined;
  } else if (state.kind === "error") {
    item.text = "$(warning) OpenForge";
    item.tooltip = state.message;
    item.backgroundColor = new vscode.ThemeColor("statusBarItem.errorBackground");
  } else {
    item.text = "$(circle-slash) OpenForge";
    item.tooltip = "OpenForge sidecar is stopped";
    item.backgroundColor = undefined;
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

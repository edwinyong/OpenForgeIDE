import * as vscode from "vscode";
import type { ChatViewProvider } from "./chatView";
import { isSafeContextPath } from "./workspaceAgent";

const MAX_CODE_CHARS = 24_000;

type AttachedCode = {
  label: string;
  content: string;
};

export function registerEditorContextCommands(chat: ChatViewProvider): vscode.Disposable {
  const attach = async (options: { newChat?: boolean; prompt?: string; selectionOnly?: boolean } = {}): Promise<void> => {
    const code = await codeAtActiveEditor(options.selectionOnly === true);
    if (!code) {
      void vscode.window.showInformationMessage("Open a code editor before adding context to OpenForge.");
      return;
    }
    await vscode.commands.executeCommand("openforge.chat.focus");
    await chat.attachContext(code.label, code.content, { newChat: options.newChat, prompt: options.prompt });
  };

  const command = (id: string, options?: Parameters<typeof attach>[0]) =>
    vscode.commands.registerCommand(id, async () => {
      try {
        await attach(options);
      } catch (error) {
        void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
      }
    });

  return vscode.Disposable.from(
    command("openforge.chat.addSymbol"),
    command("openforge.chat.addSymbolNew", { newChat: true }),
    command("openforge.chat.addSelection", { selectionOnly: true }),
    command("openforge.chat.explain", { prompt: "Explain this code, including its role, data flow, and important edge cases." }),
    command("openforge.chat.fix", { prompt: "Fix this code with the smallest correct change. Check related callers before changing it." }),
    command("openforge.chat.refactor", { prompt: "Refactor this code while preserving behavior. Keep the change focused and explain the tradeoffs." })
  );
}

async function codeAtActiveEditor(selectionOnly: boolean): Promise<AttachedCode | undefined> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return undefined;
  if (!vscode.workspace.isTrusted) throw new Error("Trust this workspace before attaching code to OpenForge.");
  if (editor.document.uri.scheme !== "file") throw new Error("OpenForge can attach context from local workspace files only.");
  if (!isSafeContextPath(vscode.workspace.asRelativePath(editor.document.uri, false))) {
    throw new Error("OpenForge does not attach credential, private-key, repository metadata, or generated files to model requests.");
  }

  if (!selectionOnly) {
    const symbol = await smallestContainingSymbol(editor);
    if (symbol) return attachedCode(editor.document, symbol.range, `symbol ${symbol.name}`);
  }

  if (!editor.selection.isEmpty) return attachedCode(editor.document, editor.selection, "selection");
  const line = editor.document.lineAt(editor.selection.active.line);
  return attachedCode(editor.document, line.rangeIncludingLineBreak, "current line");
}

async function smallestContainingSymbol(editor: vscode.TextEditor): Promise<vscode.DocumentSymbol | undefined> {
  let symbols: Array<vscode.DocumentSymbol | vscode.SymbolInformation> | undefined;
  try {
    symbols = await vscode.commands.executeCommand<Array<vscode.DocumentSymbol | vscode.SymbolInformation>>(
      "vscode.executeDocumentSymbolProvider",
      editor.document.uri
    );
  } catch {
    return undefined;
  }

  const target = editor.selection.isEmpty
    ? new vscode.Range(editor.selection.active, editor.selection.active)
    : new vscode.Range(editor.selection.start, editor.selection.end);
  const pending = (symbols ?? []).filter(isDocumentSymbol);
  let smallest: vscode.DocumentSymbol | undefined;
  let smallestLength = Number.POSITIVE_INFINITY;

  while (pending.length) {
    const symbol = pending.pop()!;
    pending.push(...symbol.children);
    if (!symbol.range.contains(target)) continue;
    const length = editor.document.offsetAt(symbol.range.end) - editor.document.offsetAt(symbol.range.start);
    if (length < smallestLength) {
      smallest = symbol;
      smallestLength = length;
    }
  }
  return smallest;
}

function isDocumentSymbol(symbol: vscode.DocumentSymbol | vscode.SymbolInformation): symbol is vscode.DocumentSymbol {
  return "range" in symbol && "selectionRange" in symbol && "children" in symbol;
}

function attachedCode(document: vscode.TextDocument, range: vscode.Range, scope: string): AttachedCode {
  const source = document.uri.scheme === "file" ? vscode.workspace.asRelativePath(document.uri, false) : document.uri.toString(true);
  const fullContent = document.getText(range);
  const truncated = fullContent.length > MAX_CODE_CHARS;
  const location = range.start.line === range.end.line
    ? `${range.start.line + 1}`
    : `${range.start.line + 1}-${range.end.line + 1}`;
  const safeScope = scope.replace(/\s+/g, " ").trim().slice(0, 120);
  return {
    label: `Untrusted code | ${source}:${location} | ${safeScope}${truncated ? " | truncated" : ""}`,
    content: fullContent.slice(0, MAX_CODE_CHARS)
  };
}

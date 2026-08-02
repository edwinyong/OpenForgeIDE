import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");
const product = JSON.parse(read("product", "openforge.product.json"));
const manifest = JSON.parse(read("extensions", "openforge", "package.json"));
const defaults = product.configurationDefaults;

assert.equal(defaults["window.menuBarVisibility"], "classic");
assert.equal(defaults["workbench.activityBar.location"], "top");
assert.equal(defaults["workbench.secondarySideBar.defaultVisibility"], "visibleInWorkspace");
assert.equal(defaults["terminal.integrated.tabs.hideCondition"], "never");
assert.ok(manifest.contributes.viewsContainers.secondarySidebar.some((item) => item.id === "openforge"));
assert.equal(manifest.contributes.keybindings, undefined, "OpenForge must not override native F-keys or editor shortcuts");

const editorCommands = ["openforge.chat.addSymbol", "openforge.chat.addSymbolNew", "openforge.chat.addSelection", "openforge.chat.explain", "openforge.chat.fix", "openforge.chat.refactor"];
for (const command of editorCommands) {
  assert.ok(manifest.contributes.commands.some((item) => item.command === command), `Missing command ${command}`);
  assert.ok(manifest.contributes.menus["editor/context"].some((item) => item.command === command), `Missing editor menu ${command}`);
}

const debugCommands = read("vendor", "code-oss", "src", "vs", "workbench", "contrib", "debug", "browser", "debugCommands.ts");
assert.match(debugCommands, /DEBUG_START_COMMAND_ID = 'workbench\.action\.debug\.start'/);
assert.match(debugCommands, /KeyCode\.F5/);

const debugContribution = read("vendor", "code-oss", "src", "vs", "workbench", "contrib", "debug", "browser", "debug.contribution.ts");
for (const label of ["Run and Debug", "Variables", "Watch", "Call Stack", "Breakpoints", "Debug Console", "MenubarDebugMenu"]) assert.ok(debugContribution.includes(label), `Missing native debug surface ${label}`);

const menubar = read("vendor", "code-oss", "src", "vs", "workbench", "browser", "parts", "titlebar", "menubar.contribution.ts");
for (const menu of ["MenubarFileMenu", "MenubarEditMenu", "MenubarSelectionMenu", "MenubarViewMenu", "MenubarGoMenu", "MenubarTerminalMenu", "MenubarHelpMenu"]) assert.ok(menubar.includes(menu), `Missing native menu ${menu}`);
for (const [path, labels] of [
  [["gotoSymbol", "browser", "goToCommands.ts"], ["Go to Definition", "Go to References", "Peek"]],
  [["rename", "browser", "rename.ts"], ["Rename Symbol"]],
  [["codeAction", "browser", "codeActionCommands.ts"], ["Refactor...", "Source Action..."]],
  [["clipboard", "browser", "clipboard.ts"], ["Cut", "Copy", "Paste", "Share"]]
]) {
  const contribution = read("vendor", "code-oss", "src", "vs", "editor", "contrib", ...path);
  for (const label of labels) assert.ok(contribution.includes(label), `Missing native editor context action ${label}`);
}

assert.ok(read("vendor", "code-oss", "src", "vs", "workbench", "browser", "actions", "layoutActions.ts").includes("workbench.action.toggleSidebarVisibility"));
assert.ok(read("vendor", "code-oss", "src", "vs", "workbench", "browser", "parts", "auxiliarybar", "auxiliaryBarActions.ts").includes("workbench.action.toggleAuxiliaryBar"));
assert.ok(read("vendor", "code-oss", "src", "vs", "workbench", "browser", "parts", "panel", "panelActions.ts").includes("workbench.action.togglePanel"));
const layout = read("vendor", "code-oss", "src", "vs", "workbench", "browser", "layout.ts");
for (const part of ["Parts.SIDEBAR_PART", "Parts.PANEL_PART", "Parts.AUXILIARYBAR_PART"]) assert.ok(layout.includes(`case ${part}:`), `Missing resizable workbench part ${part}`);
assert.ok(read("vendor", "code-oss", "src", "vs", "base", "browser", "ui", "splitview", "splitview.ts").includes("new Sash("), "Missing native drag sashes");

const terminalActions = read("vendor", "code-oss", "src", "vs", "workbench", "contrib", "terminal", "browser", "terminalActions.ts");
for (const action of ["Split Terminal", "Rename", "Kill the Active Terminal Instance", "Kill All Terminals"]) assert.ok(terminalActions.includes(action), `Missing terminal action ${action}`);
const terminalMenus = read("vendor", "code-oss", "src", "vs", "workbench", "contrib", "terminal", "browser", "terminalMenus.ts");
for (const action of ["SplitActiveTab", "MoveToEditor", "MoveIntoNewWindow", "RenameActiveTab", "JoinActiveTab", "Unsplit", "KillActiveTab"]) assert.ok(terminalMenus.includes(`TerminalCommandId.${action}`), `Missing modular terminal action ${action}`);

for (const [path, marker] of [
  [["markers", "browser", "markers.contribution.ts"], "workbench.actions.view.problems"],
  [["output", "browser", "output.contribution.ts"], '"Output"'],
  [["debug", "browser", "debug.contribution.ts"], '"Debug Console"'],
  [["terminal", "browser", "terminal.contribution.ts"], '"Terminal"'],
  [["remote", "browser", "remoteExplorer.ts"], '"Ports"']
]) assert.ok(read("vendor", "code-oss", "src", "vs", "workbench", "contrib", ...path).includes(marker), `Missing panel tab ${marker}`);

const upstreamProduct = JSON.parse(read("vendor", "code-oss", "product.json"));
for (const debuggerId of ["ms-vscode.js-debug", "ms-vscode.js-debug-companion", "ms-vscode.vscode-js-profile-table"]) assert.ok(upstreamProduct.builtInExtensions.some((item) => item.name === debuggerId), `Missing built-in debugger ${debuggerId}`);

process.stdout.write("Code-OSS debugger, menus, sidebars, panel, terminal, and OpenForge context parity passed\n");

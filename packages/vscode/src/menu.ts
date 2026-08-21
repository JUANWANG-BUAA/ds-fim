import type { FimModelAlias } from "@ds-fim/core";
import * as vscode from "vscode";
import { COMMAND } from "./ids.ts";
import { isEnabled, readModelAlias, updateEnable, updateModelAlias } from "./settings.ts";
import type { ApiKeyStore } from "./secrets.ts";
import { syncStatus, type FimStatusBar } from "./statusBar.ts";

type MenuPick = vscode.QuickPickItem & {
  action?: "toggle" | "model" | "command";
  alias?: FimModelAlias;
  command?: string;
};

export async function showStatusMenu(keys: ApiKeyStore, status: FimStatusBar): Promise<void> {
  const enabled = isEnabled();
  const current = readModelAlias();
  const hasKey = Boolean(await keys.get());

  const items: MenuPick[] = [
    {
      label: enabled
        ? vscode.l10n.t("$(circle-slash) Disable Completions")
        : vscode.l10n.t("$(check) Enable Completions"),
      description: enabled ? vscode.l10n.t("Currently on") : vscode.l10n.t("Currently off"),
      action: "toggle",
    },
    { label: "", kind: vscode.QuickPickItemKind.Separator },
    {
      label: vscode.l10n.t("$(zap) Flash"),
      description: vscode.l10n.t("Faster, cheaper"),
      detail: "deepseek-v4-flash",
      picked: current === "flash",
      action: "model",
      alias: "flash",
    },
    {
      label: vscode.l10n.t("$(rocket) Pro"),
      description: vscode.l10n.t("Slower, closer copies"),
      detail: "deepseek-v4-pro",
      picked: current === "pro",
      action: "model",
      alias: "pro",
    },
    { label: "", kind: vscode.QuickPickItemKind.Separator },
    {
      label: hasKey
        ? vscode.l10n.t("$(key) Update API Key")
        : vscode.l10n.t("$(key) Set API Key"),
      description: vscode.l10n.t("Stored in the OS keychain"),
      action: "command",
      command: COMMAND.setApiKey,
    },
    {
      label: vscode.l10n.t("$(gear) Open Settings"),
      description: vscode.l10n.t("Native Settings editor"),
      action: "command",
      command: COMMAND.openSettings,
    },
    {
      label: vscode.l10n.t("$(layout-sidebar-left) Show Sidebar"),
      action: "command",
      command: COMMAND.openSidebar,
    },
    {
      label: vscode.l10n.t("$(output) Show Last Context"),
      action: "command",
      command: COMMAND.showContext,
    },
    {
      label: vscode.l10n.t("$(sparkle) Trigger Completion"),
      action: "command",
      command: COMMAND.triggerCompletion,
    },
    {
      label: vscode.l10n.t("$(refresh) Cycle Candidate"),
      action: "command",
      command: COMMAND.cycleCandidate,
    },
    {
      label: vscode.l10n.t("$(check) Test API Key"),
      action: "command",
      command: COMMAND.testApiKey,
    },
    {
      label: vscode.l10n.t("$(wand) Suggest Config"),
      action: "command",
      command: COMMAND.suggestConfig,
    },
    {
      label: vscode.l10n.t("$(graph-line) Feedback Stats"),
      action: "command",
      command: COMMAND.showFeedback,
    },
  ];

  if (hasKey) {
    items.push({
      label: vscode.l10n.t("$(trash) Clear API Key"),
      action: "command",
      command: COMMAND.clearApiKey,
    });
  }

  const picked = await vscode.window.showQuickPick(items, {
    title: "DeepSeek FIM",
    placeHolder: vscode.l10n.t("Choose an action"),
    matchOnDescription: true,
    ignoreFocusOut: true,
  });
  if (!picked?.action) {
    return;
  }
  if (picked.action === "toggle") {
    await updateEnable(!enabled);
    await syncStatus(status, Boolean(await keys.get()));
    return;
  }
  if (picked.action === "model" && picked.alias) {
    await updateModelAlias(picked.alias);
    await syncStatus(status, hasKey);
    return;
  }
  if (picked.action === "command" && picked.command) {
    await vscode.commands.executeCommand(picked.command);
  }
}

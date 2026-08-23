import { createFimClient, type FimModelAlias } from "@ds-fim/core";
import * as vscode from "vscode";
import type { FeedbackTracker } from "./feedback.ts";
import { COMMAND, EXTENSION_ID } from "./ids.ts";
import { showStatusMenu } from "./menu.ts";
import type { DsFimCompletionProvider } from "./provider.ts";
import type { ApiKeyStore } from "./secrets.ts";
import { isEnabled, readFimConfig, updateEnable, updateModelAlias, updateSettings } from "./settings.ts";
import { SIDEBAR_VIEW_ID } from "./sidebar.ts";
import { syncStatus, type FimStatusBar } from "./statusBar.ts";
import type { UiHub } from "./ui-hub.ts";

export function registerCommands(
  context: vscode.ExtensionContext,
  keys: ApiKeyStore,
  status: FimStatusBar,
  provider: DsFimCompletionProvider,
  output: vscode.OutputChannel,
  hub: UiHub,
  feedback: FeedbackTracker,
): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(COMMAND.showMenu, () => showStatusMenu(keys, status)),
    vscode.commands.registerCommand(COMMAND.openSettings, async () => {
      await vscode.commands.executeCommand("workbench.action.openSettings", `@ext:${EXTENSION_ID}`);
    }),
    vscode.commands.registerCommand(COMMAND.openSidebar, async () => {
      await vscode.commands.executeCommand(`${SIDEBAR_VIEW_ID}.focus`);
    }),
    vscode.commands.registerCommand(COMMAND.selectModel, async (alias?: FimModelAlias) => {
      let chosen = alias;
      if (!chosen) {
        const picked = await vscode.window.showQuickPick(
          [
            { label: "Flash", description: "deepseek-v4-flash", alias: "flash" as const },
            { label: "Pro", description: "deepseek-v4-pro", alias: "pro" as const },
          ] satisfies Array<vscode.QuickPickItem & { alias: FimModelAlias }>,
          { title: vscode.l10n.t("FIM model"), placeHolder: vscode.l10n.t("Choose a model") },
        );
        chosen = picked?.alias;
      }
      if (!chosen) {
        return;
      }
      await updateModelAlias(chosen);
      await syncStatus(status, Boolean(await keys.get()));
    }),
    vscode.commands.registerCommand(COMMAND.setApiKey, async () => {
      const value = await vscode.window.showInputBox({
        title: vscode.l10n.t("DeepSeek API Key"),
        prompt: vscode.l10n.t("Stored in the OS keychain via SecretStorage. Never written to settings.json."),
        password: true,
        ignoreFocusOut: true,
        placeHolder: "sk-… or provider key",
        validateInput: (text) =>
          text.trim().length === 0
            ? vscode.l10n.t("API key cannot be empty")
            : undefined,
      });
      if (!value) {
        return;
      }
      try {
        await keys.set(value);
        await syncStatus(status, true);
        hub.ping();
        void vscode.window.showInformationMessage(vscode.l10n.t("DeepSeek FIM: API key saved."));
      } catch (error) {
        void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
      }
    }),
    vscode.commands.registerCommand(COMMAND.clearApiKey, async () => {
      await keys.clear();
      await syncStatus(status, false);
      hub.ping();
      void vscode.window.showInformationMessage(vscode.l10n.t("DeepSeek FIM: API key cleared."));
    }),
    vscode.commands.registerCommand(COMMAND.toggle, async () => {
      await updateEnable(!isEnabled());
      await syncStatus(status, Boolean(await keys.get()));
    }),
    vscode.commands.registerCommand(COMMAND.showContext, () => {
      const parts = provider.lastParts;
      output.show(true);
      if (!parts) {
        output.appendLine(vscode.l10n.t("No completion has run in this session."));
        return;
      }
      output.appendLine("--- last assembled context ---");
      output.appendLine(
        `extras=${parts.extrasChars} header=${parts.headerChars} near=${parts.nearChars} suffix=${parts.suffixChars} gap=${parts.gap}`,
      );
      output.appendLine(`prompt chars=${parts.prompt.length}`);
      output.appendLine(parts.prompt.slice(0, 4000));
      if (parts.prompt.length > 4000) {
        output.appendLine("…");
      }
    }),
    vscode.commands.registerCommand(COMMAND.triggerCompletion, () => {
      void vscode.commands.executeCommand("editor.action.inlineSuggest.trigger");
    }),
    vscode.commands.registerCommand(COMMAND.cycleCandidate, () => {
      void vscode.commands.executeCommand("editor.action.inlineSuggest.next");
    }),
    vscode.commands.registerCommand(COMMAND.testApiKey, async () => {
      const apiKey = await keys.get();
      if (!apiKey) {
        void vscode.window.showErrorMessage(vscode.l10n.t("Set an API key first."));
        return;
      }
      const config = readFimConfig();
      const client = createFimClient(config);
      try {
        await client.complete({
          apiBase: config.apiBase,
          apiKey,
          model: config.model,
          prompt: "// ping\n",
          suffix: "",
          maxTokens: 1,
          temperature: 0,
          stop: [],
          timeoutMs: 5000,
          signal: new AbortController().signal,
        });
        void vscode.window.showInformationMessage(vscode.l10n.t("DeepSeek FIM: API key works."));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        void vscode.window.showErrorMessage(vscode.l10n.t("DeepSeek FIM: API key check failed — {0}", message));
      }
    }),
    vscode.commands.registerCommand(COMMAND.suggestConfig, async () => {
      const presets = [
        {
          label: vscode.l10n.t("$(zap) Fast & Cheap"),
          description: vscode.l10n.t("Flash, smaller output, tighter context"),
          settings: { model: "flash", maxOutputTokens: 64, temperature: 0.1, maxInputChars: 16_000, maxSuffixChars: 4_000, maxExtraFiles: 1, maxCandidates: 1 },
        },
        {
          label: vscode.l10n.t("$(balance) Balanced"),
          description: vscode.l10n.t("Current defaults"),
          settings: { model: "flash", maxOutputTokens: 128, temperature: 0.2, maxInputChars: 32_000, maxSuffixChars: 8_000, maxExtraFiles: 2, maxCandidates: 1 },
        },
        {
          label: vscode.l10n.t("$(rocket) Quality"),
          description: vscode.l10n.t("Pro, more output, more context"),
          settings: { model: "pro", maxOutputTokens: 256, temperature: 0.3, maxInputChars: 64_000, maxSuffixChars: 12_000, maxExtraFiles: 4, maxCandidates: 2 },
        },
        {
          label: vscode.l10n.t("$(database) Codebase Aware"),
          description: vscode.l10n.t("Include workspace-related files"),
          settings: { model: "flash", maxOutputTokens: 128, temperature: 0.2, includeCodebase: true, maxCodebaseFiles: 5, codebaseBudgetChars: 16_000, maxExtraFiles: 3 },
        },
      ];
      const picked = await vscode.window.showQuickPick(presets, {
        title: vscode.l10n.t("DeepSeek FIM config preset"),
        placeHolder: vscode.l10n.t("Choose a preset"),
      });
      if (!picked) {
        return;
      }
      await updateSettings(picked.settings);
      hub.ping();
      void vscode.window.showInformationMessage(vscode.l10n.t("DeepSeek FIM: preset applied."));
    }),
    vscode.commands.registerCommand(COMMAND.showFeedback, () => {
      const stats = feedback.getStats();
      const rate = Math.round(feedback.acceptanceRate() * 100);
      void vscode.window.showInformationMessage(
        vscode.l10n.t(
          "DeepSeek FIM feedback: {0} shown, {1} accepted, {2} partial, {3} rejected, acceptance {4}%.",
          stats.shown,
          stats.accepted,
          stats.partialAccepted,
          stats.rejected,
          rate,
        ),
      );
    }),
    vscode.commands.registerCommand(COMMAND.suggestNextEdit, () =>
      vscode.commands.executeCommand("editor.action.quickFix"),
    ),
    vscode.commands.registerCommand(COMMAND.suggestTestFile, () =>
      vscode.commands.executeCommand("editor.action.sourceAction"),
    ),
  );
}
